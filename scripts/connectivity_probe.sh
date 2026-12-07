#!/bin/bash
set -euo pipefail

result_dir="${1:?Missing probe result directory}"
proxy_args=(--noproxy '*')
if [[ -n "${CONNECTIVITY_PROXY:-}" ]]; then
  proxy_args=(--proxy "$CONNECTIVITY_PROXY" --noproxy '')
  [[ -z "${CONNECTIVITY_PROXY_USER:-}" ]] || proxy_args+=(--proxy-user "$CONNECTIVITY_PROXY_USER")
fi

probe_site() {
  local order="$1" key="$2" name="$3" url="$4"
  local output code ttfb rc=0 status

  # Send the usual GET, with curl in headers-only mode so the body never delays the result.
  output=$(curl --disable "${proxy_args[@]}" --head --request GET --location --silent \
    --connect-timeout 5 --max-time 5 --output /dev/null --write-out '%{http_code} %{time_starttransfer}' \
    "$url") || rc=$?
  read -r code ttfb <<< "$output"
  case "$rc" in
    0) case "$code" in
         2??|3??) status=ok ;;
         *) status=http-error ;;
       esac ;;
    5|6) status=dns-error ;;
    28) status=timeout ;;
    *) status=connection-error ;;
  esac

  local result="$result_dir/$order.json"
  jq -cn --arg key "$key" --arg name "$name" --arg url "$url" --arg status "$status" \
    --arg code "${code:-000}" --arg ttfb "$ttfb" \
    --arg time "$(TZ=Asia/Shanghai date '+%Y-%m-%d %H:%M:%S')" \
    '{key: $key, name: $name, url: $url, status: $status, reachable: ($status == "ok"),
      httpCode: $code, checkedAtShanghai: $time,
      latencyMs: (if $status == "ok" or $status == "http-error"
                  then (($ttfb | tonumber) * 1000 | round) else -1 end)}' > "$result.tmp"
  mv "$result.tmp" "$result"
}

probe_site 1 youtube YouTube "${PROXY_TEST_URL_YOUTUBE:-https://www.youtube.com/generate_204}" &
pids=("$!")
probe_site 2 github GitHub "${PROXY_TEST_URL_GITHUB:-https://github.com/}" &
pids+=("$!")
probe_site 3 tmdb TMDB "${PROXY_TEST_URL_TMDB:-https://www.themoviedb.org/}" &
pids+=("$!")
probe_site 4 baidu 百度 "${PROXY_TEST_URL_BAIDU:-https://www.baidu.com/}" &
pids+=("$!")

failed=0
for pid in "${pids[@]}"; do
  wait "$pid" || failed=1
done
exit "$failed"
