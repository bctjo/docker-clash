"""Exercise the Portal queue and scheduler with a fake core and isolated files."""
import hashlib
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile
import unittest

import yaml


ROOT = Path(__file__).resolve().parents[1]
ACTIVE = 'https://subscription.invalid/active'
OTHER = 'https://subscription.invalid/other'
BASH = shutil.which('bash')
RUNNER = r'''
source "$TEST_ROOT/functions.sh"

curl() {
    local headers output user_agent
    if [[ "$1" == -fsSL ]]; then
        while [[ "$1" != -- ]]; do
            case "$1" in
                -A) user_agent="$2" ;;
                -D) headers="$2" ;;
                -o) output="$2" ;;
            esac
            shift
        done
        printf '%s\n' "$user_agent" >> "$TEST_ROOT/user-agents"
        printf '%s\n' "$2" >> "$TEST_ROOT/downloads"
        printf 'subscription-userinfo: upload=1; download=2; total=1000; expire=0\n' > "$headers"
        if [[ "$2" == */other ]]; then
            cp "$TEST_ROOT/other.yaml" "$output"
        else
            cp "$TEST_ROOT/download.yaml" "$output"
        fi
        return
    fi

    sha256sum "$APPLIED_STATE_FILE" | cut -d' ' -f1 >> "$TEST_ROOT/reload-states"
    # Model a core that can read the candidate before reporting an API error.
    if [[ "$TEST_OUTCOME" == reload-failure && ! -f "$TEST_ROOT/reload-failed" ]]; then
        cp "$CONFIG_FILE" "$TEST_ROOT/rejected-by-api.yaml"
        touch "$TEST_ROOT/reload-failed"
        printf 500
    else
        printf 204
    fi
    cp "$CONFIG_FILE" "$TEST_ROOT/loaded.yaml"
    if [[ "$TEST_OUTCOME" == concurrent-settings ]]; then
        cp "$TEST_ROOT/newer-settings.json" "$SETTINGS_PUBLIC"
    fi
}

mv() {
    if [[ "$TEST_OUTCOME" == publish-failure && "$2" == "$APPLIED_STATE_FILE" ]]; then
        return 1
    fi
    command mv "$@"
}

date() {
    if [[ "$*" != +%s ]]; then
        command date "$@"
    elif [[ -e "$TEST_ROOT/tick" ]]; then
        echo 160
    else
        echo 100
    fi
}

sleep() {
    if [[ "$1" == 2 && "$TEST_ENTRY" == scheduled && ! -e "$TEST_ROOT/tick" ]]; then
        touch "$TEST_ROOT/tick"
    elif [[ "$TEST_ENTRY" == switch && -f "$TEST_ROOT/pending-subscriptions.json" ]]; then
        mv "$TEST_ROOT/pending-subscriptions.json" "$SUBSCRIPTIONS_PUBLIC"
    else
        exit 0
    fi
}

case "$TEST_ENTRY" in
    initial) update_resources initial active ;;
    metadata) write_portal_config; write_setup_status pending true true ;;
    manual|validate) watch_portal_update ;;
    scheduled|switch|settings) auto_update_loop ;;
esac
'''


@unittest.skipUnless(BASH and all(shutil.which(tool) for tool in ('jq', 'flock', 'timeout')), 'requires runtime shell tools')
class SubscriptionUpdateTest(unittest.TestCase):
    def setUp(self):
        version = subprocess.check_output([BASH, '-c', 'echo "${BASH_VERSINFO[0]}"'], text=True)
        if int(version) < 4:
            self.skipTest('requires Bash 4 or newer')
        directory = tempfile.TemporaryDirectory(prefix='subscription-update-')
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.config = self.root / 'config'
        self.portal = self.root / 'portal'
        for path in (self.config, self.portal / 'requests/updates', self.portal / 'tasks',
                     self.portal / 'setup/requests', self.root / 'bin'):
            path.mkdir(parents=True)
        functions = (ROOT / 'entrypoint.sh').read_text().split('# ========= 主逻辑 =========', 1)[0]
        functions = functions.replace('/root/.config/clash', '$TEST_ROOT/config')
        functions = functions.replace('/tmp/', '$TEST_ROOT/tmp/').replace('/opt/portal', '$TEST_ROOT/portal')
        functions = functions.replace('/etc/nginx/.portal_htpasswd', '$TEST_ROOT/htpasswd')
        for name in ('config_tool.py', 'password_tool.py', 'latency_tasks.sh'):
            functions = functions.replace(f'/opt/scripts/{name}', shlex.quote(str(ROOT / 'scripts' / name)))
        self.write('functions.sh', functions)
        self.write('runner.sh', RUNNER)
        self.write('bin/clash', '#!/bin/sh\nprintf "test\n" >> "$TEST_ROOT/validations"\ntest -s "$4" && ! grep -q Rejected "$4"\n')
        (self.root / 'bin/clash').chmod(0o700)
        self.settings = {'autoEnabled': True, 'intervalMinutes': 1, 'builtinEnabled': False,
                         'proxyUsername': 'previous', 'proxyPassword': 'fixture-password'}
        for folder in ('config', 'portal'):
            self.write(f'{folder}/settings.json', json.dumps(self.settings))
            self.write(f'{folder}/subscriptions.json', json.dumps({'active': 0, 'urls': [ACTIVE, OTHER]}))
        self.write('config/portal.json', '{"secret":"fixture-secret"}\n')
        self.write('download.yaml', self.subscription('Previous'))
        self.write('other.yaml', self.subscription('Other'))
        self.run_worker('initial')
        self.cache = self.config / 'proxies' / hashlib.md5(ACTIVE.encode()).hexdigest()
        self.other_cache = self.config / 'proxies' / hashlib.md5(OTHER.encode()).hexdigest()
        self.write('loaded.yaml', (self.config / 'config.yaml').read_text())
        for filename in ('downloads', 'validations'):
            self.write(filename, '')

    def write(self, name, content):
        (self.root / name).write_text(content)

    @staticmethod
    def subscription(name):
        return f'proxies: [{{name: {name}, type: http, server: 127.0.0.1, port: 10000}}]\nrules: ["MATCH,DIRECT"]\n'

    def run_worker(self, entry, outcome='', env_ua=''):
        if entry == 'manual':
            self.write('portal/requests/updates/manual-update', '{"scope":"active"}')
        process = subprocess.run([BASH, self.root / 'runner.sh'], capture_output=True, text=True, timeout=30, env={
            **os.environ, 'TEST_ROOT': str(self.root), 'TEST_ENTRY': entry, 'TEST_OUTCOME': outcome,
            'SUBSCR_UA': env_ua, 'GEODATA_AUTO_UPDATE': 'false',
            'PATH': f'{self.root / "bin"}{os.pathsep}{os.environ["PATH"]}',
        })
        self.assertEqual(process.returncode, 0, process.stdout + process.stderr)
        return process.stdout

    def check_update(self, entry, outcome):
        files = [self.config / name for name in ('config.yaml', 'applied-state.json', 'config.raw.yaml', 'status.json')]
        files += [self.cache, self.root / 'loaded.yaml']
        before = [path.read_bytes() for path in files]
        name = 'Rejected' if outcome == 'invalid' else 'Candidate'
        self.write('download.yaml', self.subscription(name))
        if outcome == 'concurrent-settings':
            self.write('portal/settings.json', json.dumps({**self.settings, 'proxyUsername': 'candidate-user'}))
            latest = {**self.settings, 'proxyUsername': 'newer'}
            self.write('newer-settings.json', json.dumps(latest))
        logs = self.run_worker(entry, outcome)
        failed = outcome in ('invalid', 'reload-failure', 'publish-failure')
        self.assertEqual((self.root / 'downloads').read_text().splitlines(), [ACTIVE] if entry == 'manual' else [ACTIVE, OTHER])
        self.assertEqual((self.root / 'validations').read_text().splitlines(), ['test'] * (1 if entry == 'manual' else 2))
        if entry == 'manual':
            result = json.loads((self.portal / 'tasks/manual-update.json').read_text())
            self.assertEqual(result['state'], 'failed' if failed else 'success')
        else:
            self.assertIn('Scheduled update failed' if failed else '配置已成功应用', logs)
        reload_states = self.root / 'reload-states'
        if outcome == 'invalid':
            self.assertFalse(reload_states.exists())
        else:
            old_hash = hashlib.sha256(before[1]).hexdigest()
            self.assertEqual(reload_states.read_text().splitlines(), [old_hash] * (2 if failed else 1))
        if failed:
            self.assertEqual([path.read_bytes() for path in files], before)
            self.assertFalse(self.other_cache.exists())
            if outcome == 'reload-failure':
                self.assertIn('Candidate', (self.root / 'rejected-by-api.yaml').read_text())
        else:
            config = yaml.safe_load(files[0].read_text())
            applied = json.loads(files[1].read_text())
            self.assertEqual(config['proxies'][0]['name'], name)
            self.assertEqual(applied['url'], ACTIVE)
            self.assertEqual(applied['configSha256'], hashlib.sha256(files[0].read_bytes()).hexdigest())
            self.assertEqual(config['authentication'], [f'{applied["proxyUsername"]}:{applied["proxyPassword"]}'])
            self.assertEqual(files[0].read_bytes(), files[-1].read_bytes())
            self.assertEqual(self.cache.read_text(), self.subscription(name))
            self.assertEqual(self.other_cache.exists(), entry == 'scheduled')
            if outcome == 'concurrent-settings':
                self.assertEqual(json.loads((self.portal / 'settings.json').read_text()), latest)
                self.assertEqual(applied['proxyUsername'], 'candidate-user')

    def test_subscription_ua_for_validation_manual_and_scheduled_downloads(self):
        preset = 'clash-verge/v2.4.4'
        self.write('portal/settings.json', json.dumps({**self.settings, 'subscriptionUserAgent': preset}))
        self.run_worker('settings')
        self.assertEqual(json.loads((self.config / 'settings.json').read_text())['subscriptionUserAgent'], preset)
        (self.portal / 'requests/validations').mkdir()
        self.write('portal/requests/validations/check', json.dumps({'url': ACTIVE}))
        self.run_worker('validate')
        self.assertTrue(json.loads((self.portal / 'tasks/check.json').read_text())['ok'])
        self.run_worker('manual')
        self.run_worker('scheduled')
        self.assertEqual((self.root / 'user-agents').read_text().splitlines(), ['ClashMeta'] + [preset] * 4)

    def test_environment_ua_locks_only_ua_and_preserves_saved_preset(self):
        env = 'Client/2.0 (test | "mobile")'
        preset = {**self.settings, 'subscriptionUserAgent': 'mihomo'}
        self.write('portal/settings.json', json.dumps(preset))
        self.run_worker('settings')
        self.run_worker('metadata', env_ua=env)
        for path in ('connection.json', 'setup/status.json'):
            self.assertEqual(json.loads((self.portal / path).read_text())['environmentUA'], env)
        self.assertNotIn('Client/2.0', (self.portal / 'config.js').read_text())
        changed = {**preset, 'requestId': 'locked', 'subscriptionUserAgent': 'Clash.Meta'}
        self.write('portal/settings.json', json.dumps(changed))
        self.run_worker('settings', env_ua=env)
        result = json.loads((self.portal / 'tasks/locked.json').read_text())
        self.assertEqual(result['state'], 'failed')
        self.assertIn('SUBSCR_UA', result['message'])
        self.assertEqual(json.loads((self.portal / 'settings.json').read_text()), preset)
        self.run_worker('scheduled', env_ua=env)
        changed = {**preset, 'requestId': 'other', 'autoEnabled': False}
        self.write('portal/settings.json', json.dumps(changed))
        self.run_worker('settings', env_ua=env)
        self.assertEqual(json.loads((self.portal / 'tasks/other.json').read_text())['state'], 'success')
        self.assertEqual(json.loads((self.config / 'settings.json').read_text()), changed)
        self.assertNotIn('Client/2.0', (self.config / '.env').read_text())
        self.run_worker('manual', env_ua=env)
        self.run_worker('manual', env_ua='ClashMeta')
        self.run_worker('manual')
        self.assertEqual((self.root / 'user-agents').read_text().splitlines(),
                         ['ClashMeta', env, env, env, 'ClashMeta', 'mihomo'])

    def test_invalid_ua_cannot_reach_curl_before_settings_validation(self):
        settings = {**self.settings, 'subscriptionUserAgent': 'Client\r\nInjected: value', 'requestId': 'bad-ua'}
        self.write('portal/settings.json', json.dumps(settings))
        self.run_worker('manual')
        self.assertEqual((self.root / 'downloads').read_text(), '')
        self.run_worker('settings')
        for task in ('manual-update', 'bad-ua'):
            result = json.loads((self.portal / f'tasks/{task}.json').read_text())
            self.assertEqual(result['state'], 'failed')
            self.assertIn('UA', result['message'])
        self.assertEqual(json.loads((self.portal / 'settings.json').read_text()), self.settings)

    def test_manual_invalid_candidate(self):
        self.check_update('manual', 'invalid')

    def test_manual_reload_failure(self):
        self.check_update('manual', 'reload-failure')

    def test_manual_applied_state_publish_failure(self):
        self.check_update('manual', 'publish-failure')

    def test_manual_success_with_concurrent_settings_save(self):
        self.check_update('manual', 'concurrent-settings')

    def test_scheduled_invalid_candidate(self):
        self.check_update('scheduled', 'invalid')

    def test_scheduled_reload_failure(self):
        self.check_update('scheduled', 'reload-failure')

    def test_scheduled_success(self):
        self.check_update('scheduled', 'success')

    def test_failed_switch_restores_selection_when_applied_url_was_removed(self):
        files = [self.config / name for name in ('config.yaml', 'applied-state.json', 'subscriptions.json')]
        before = [path.read_bytes() for path in files]
        self.write('pending-subscriptions.json', json.dumps({'active': 0, 'urls': [OTHER], 'requestId': 'replace'}))
        self.run_worker('switch', 'reload-failure')
        result = json.loads((self.portal / 'tasks/replace.json').read_text())
        self.assertEqual(result['state'], 'failed')
        self.assertEqual([path.read_bytes() for path in files], before)
        self.assertEqual((self.portal / 'subscriptions.json').read_bytes(), before[2])
        self.assertEqual((self.root / 'loaded.yaml').read_bytes(), before[0])
