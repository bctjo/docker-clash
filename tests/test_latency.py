"""Verify the Portal request-file worker with isolated HTTP fixtures and a local mihomo."""
from collections import Counter
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import tempfile
import threading
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
MIHOMO = Path(os.environ.get('LATENCY_TEST_MIHOMO', '/usr/bin/clash'))


class LatencyTests(unittest.TestCase):
    @unittest.skipUnless(MIHOMO.is_file(), 'requires LATENCY_TEST_MIHOMO or the runtime image')
    def test_request_worker_publishes_partial_results_and_coalesces_refreshes(self):
        hits = Counter()
        hits_lock = threading.Lock()
        release = threading.Event()
        direct_arrivals = threading.Barrier(4, timeout=3)

        class Origin(BaseHTTPRequestHandler):
            def do_GET(self):
                with hits_lock:
                    hits[self.path] += 1
                    first = hits[self.path] == 1
                if first:
                    direct_arrivals.wait()
                if self.path == '/timeout':
                    release.wait(10)
                    return
                if self.path == '/delayed':
                    time.sleep(0.3)
                self.send_response(403 if self.path == '/forbidden' else 200)
                self.send_header('Content-Length', '2')
                self.end_headers()
                if self.path == '/slow-body':
                    release.wait(10)
                try:
                    self.wfile.write(b'ok')
                except (BrokenPipeError, ConnectionResetError):
                    pass

            def log_message(self, *args):
                pass

        def eventually(check, seconds=8):
            deadline = time.monotonic() + seconds
            while time.monotonic() < deadline:
                value = check()
                if value:
                    return value
                time.sleep(0.05)
            self.fail('Timed out waiting for a latency task update')

        with tempfile.TemporaryDirectory(prefix='portal-latency-') as directory, \
                ThreadingHTTPServer(('127.0.0.1', 0), Origin) as origin, \
                ThreadingHTTPServer(('127.0.0.1', 0), Origin) as rejected, ExitStack() as cleanup:
            base = Path(directory)
            for server in (origin, rejected):
                threading.Thread(target=server.serve_forever, daemon=True).start()
                cleanup.callback(server.shutdown)
            cleanup.callback(release.set)
            with socket.socket() as reservation:
                reservation.bind(('127.0.0.1', 0))
                mixed_port = reservation.getsockname()[1]

            # JSON is also valid YAML. Only the first local listener is allowed through the rules.
            config = base / 'config.yaml'
            config.write_text(json.dumps({
                'mixed-port': mixed_port, 'mode': 'rule', 'allow-lan': False,
                'log-level': 'silent', 'ipv6': False,
                'authentication': ['fixture-user:fixture-password'],
                'profile': {'store-selected': False, 'store-fake-ip': False},
                'rules': [f'DST-PORT,{origin.server_port},DIRECT', 'MATCH,REJECT'],
            }))
            with (base / 'mihomo.log').open('w') as log:
                core = subprocess.Popen([MIHOMO, '-d', base, '-f', config], stdout=log, stderr=log)

            def mixed_is_ready():
                if core.poll() is not None:
                    self.fail((base / 'mihomo.log').read_text())
                try:
                    with socket.create_connection(('127.0.0.1', mixed_port), timeout=0.1):
                        return True
                except OSError:
                    return False

            def stop(process, *, group=False):
                if group:
                    try:
                        os.killpg(process.pid, signal.SIGTERM)
                    except ProcessLookupError:
                        pass
                elif process.poll() is None:
                    process.terminate()
                process.wait(timeout=5)

            cleanup.callback(stop, core)
            eventually(mixed_is_ready)

            env = dict(os.environ, TMP_DIR=directory, CONFIG_FILE=str(config),
                       CLASH_MIXED_PORT=str(mixed_port), PORTAL_TASK_DIR=str(base / 'tasks'),
                       PORTAL_REQUEST_DIR=str(base / 'requests'))
            for mode, script in [('browser', 'connectivity_probe.sh'), ('router', 'proxy_connectivity_probe.sh')]:
                upper = mode.upper()
                env[f'PORTAL_LATENCY_{upper}_TRIGGER'] = str(base / f'trigger-{mode}')
                env[f'PORTAL_LATENCY_{upper}_FILE'] = str(base / f'cache-{mode}.json')
                env[f'PORTAL_LATENCY_{upper}_PUBLIC'] = str(base / f'latency-{mode}.json')
                env[f'LATENCY_{upper}_PROBE_SCRIPT'] = str(ROOT / 'scripts' / script)
                (base / 'requests' / f'latency-{mode}').mkdir(parents=True)
            (base / 'tasks').mkdir()
            for key, server, path in [
                ('YOUTUBE', origin, 'delayed'), ('GITHUB', origin, 'slow-body'),
                ('TMDB', origin, 'forbidden'), ('BAIDU', rejected, 'timeout'),
            ]:
                env[f'PROXY_TEST_URL_{key}'] = f'http://127.0.0.1:{server.server_port}/{path}'

            # Source the production worker without executing container setup or touching its paths.
            entrypoint = (ROOT / 'entrypoint.sh').read_text()
            helpers = entrypoint[entrypoint.index('log() {'):entrypoint.index('curl_subscription() {')]
            runner = '''
if ! command -v timeout >/dev/null; then
    timeout() {
        python3 -c 'import subprocess, sys; sys.exit(subprocess.call(sys.argv[2:], timeout=float(sys.argv[1])))' "$@"
    }
fi
source "$1"
init_latency_cache
watch_portal_latency
'''
            seed = {'mode': 'browser', 'checkedAtShanghai': '2000-01-01 00:00:00', 'sites': []}
            browser_cache = base / 'latency-browser.json'
            (base / 'cache-browser.json').write_text(json.dumps(seed))
            process = subprocess.Popen(
                ['bash', '-ec', helpers + runner, 'latency-worker', ROOT / 'scripts' / 'latency_tasks.sh'],
                env=env, start_new_session=True,
            )
            cleanup.callback(stop, process, group=True)

            def submit(mode, task):
                # Equivalent to the file published by the Portal's WebDAV PUT.
                payload = base / 'payload'
                payload.write_text('1')
                payload.replace(base / 'requests' / f'latency-{mode}' / task)

            def read_task(task, state, keys=()):
                try:
                    value = json.loads((base / 'tasks' / f'{task}.json').read_text())
                except FileNotFoundError:
                    return None
                return value if value['state'] == state and set(keys) <= {
                    site['key'] for site in value['sites']
                } else None

            start = time.monotonic()
            submit('browser', 'first')
            partial = eventually(lambda: read_task('first', 'running', ('github', 'tmdb')), seconds=4)
            self.assertLess(len(partial['sites']), 4)
            self.assertEqual(json.loads(browser_cache.read_text()), seed)
            self.assertEqual(json.loads((base / 'latency-router.json').read_text()), {'mode': 'router', 'sites': []})
            submit('browser', 'joined')
            submit('router', 'mixed')
            joined_partial = eventually(lambda: read_task('joined', 'running', ('github', 'tmdb')), seconds=3)
            self.assertEqual(joined_partial['requestId'], 'joined')
            self.assertFalse((base / 'tasks' / 'mixed.json').exists())

            terminal = eventually(lambda: read_task('first', 'success'))
            self.assertLess(time.monotonic() - start, 7.5)
            joined = eventually(lambda: read_task('joined', 'success'))
            self.assertEqual(terminal['requestId'], 'first')
            self.assertEqual(terminal['sites'], joined['sites'])
            self.assertEqual(terminal['sites'], json.loads(browser_cache.read_text())['sites'])
            sites = {site['key']: site for site in terminal['sites']}
            self.assertEqual(list(sites), ['youtube', 'github', 'tmdb', 'baidu'])
            self.assertGreaterEqual(sites['youtube']['latencyMs'], 250)
            self.assertEqual(sites['github']['status'], 'ok')
            self.assertLess(sites['github']['latencyMs'], 1000)
            self.assertEqual((sites['tmdb']['status'], sites['tmdb']['httpCode']), ('http-error', '403'))
            self.assertEqual((sites['baidu']['status'], sites['baidu']['latencyMs']), ('timeout', -1))
            for site in sites.values():
                self.assertRegex(site['checkedAtShanghai'], r'^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$')

            mixed = eventually(lambda: read_task('mixed', 'success'))
            self.assertEqual(mixed['mode'], 'router')
            mixed_sites = {site['key']: site for site in mixed['sites']}
            self.assertTrue(mixed_sites['youtube']['reachable'])
            self.assertTrue(mixed_sites['github']['reachable'])
            self.assertFalse(mixed_sites['baidu']['reachable'])
            with hits_lock:
                checks = hits.copy()
            self.assertEqual(checks, {'/delayed': 2, '/slow-body': 2, '/forbidden': 2, '/timeout': 1})

            mixed_cache = base / 'latency-router.json'
            saved = mixed_cache.read_bytes()
            config.write_text('[')
            submit('router', 'failure')
            failed = eventually(lambda: read_task('failure', 'failed'))
            self.assertEqual(failed['sites'], [])
            self.assertEqual(mixed_cache.read_bytes(), saved)

    def test_dns_and_connection_errors_are_distinct(self):
        class Disconnect(BaseHTTPRequestHandler):
            def do_GET(self):
                self.close_connection = True

        with tempfile.TemporaryDirectory(prefix='portal-latency-errors-') as directory, \
                ThreadingHTTPServer(('127.0.0.1', 0), Disconnect) as closed, ExitStack() as cleanup:
            base = Path(directory)
            sites = base / 'sites'
            sites.mkdir()
            threading.Thread(target=closed.serve_forever, daemon=True).start()
            cleanup.callback(closed.shutdown)
            url = f'http://127.0.0.1:{closed.server_port}'
            curl = base / 'curl'
            curl.write_text('''#!/bin/bash
case "${!#}" in
    */dns-fixture) printf '000 0.000000'; exit 6 ;;
esac
exec "$FIXTURE_CURL" "$@"
''')
            curl.chmod(0o755)
            env = dict(os.environ, PATH=f'{base}{os.pathsep}{os.environ["PATH"]}', FIXTURE_CURL=shutil.which('curl'),
                       CONNECTIVITY_PROXY='', PROXY_TEST_URL_YOUTUBE=url + '/dns-fixture',
                       PROXY_TEST_URL_GITHUB=url, PROXY_TEST_URL_TMDB=url, PROXY_TEST_URL_BAIDU=url)
            subprocess.run([ROOT / 'scripts' / 'connectivity_probe.sh', sites], env=env, timeout=8, check=True)
            results = [json.loads(path.read_text()) for path in sorted(sites.glob('*.json'))]
            self.assertEqual([site['status'] for site in results], ['dns-error'] + ['connection-error'] * 3)
            self.assertTrue(all(site['latencyMs'] == -1 for site in results))


if __name__ == '__main__':
    unittest.main()
