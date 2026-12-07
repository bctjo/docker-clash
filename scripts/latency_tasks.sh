#!/bin/bash

# Sourced by entrypoint.sh with the Portal paths and shared helpers already defined.
write_latency_default() {
    local mode="$1" target_file="$2" target_public="$3"
    printf '{"mode":"%s","sites":[]}\n' "$mode" > "$target_file"
    cp "$target_file" "$target_public"
    ensure_public_file_readable "$target_public"
}

init_latency_cache() {
    if [[ -f "$PORTAL_LATENCY_BROWSER_FILE" ]]; then
        cp "$PORTAL_LATENCY_BROWSER_FILE" "$PORTAL_LATENCY_BROWSER_PUBLIC"
        ensure_public_file_readable "$PORTAL_LATENCY_BROWSER_PUBLIC"
    else
        write_latency_default browser "$PORTAL_LATENCY_BROWSER_FILE" "$PORTAL_LATENCY_BROWSER_PUBLIC"
    fi
    if [[ -f "$PORTAL_LATENCY_ROUTER_FILE" ]]; then
        cp "$PORTAL_LATENCY_ROUTER_FILE" "$PORTAL_LATENCY_ROUTER_PUBLIC"
        ensure_public_file_readable "$PORTAL_LATENCY_ROUTER_PUBLIC"
    else
        write_latency_default router "$PORTAL_LATENCY_ROUTER_FILE" "$PORTAL_LATENCY_ROUTER_PUBLIC"
    fi
}

claim_latency_requests() {
    local mode="$1" claimed_dir="$2" trigger="$3"
    local request id found=false
    if [[ -f "$trigger" ]] && rm -f "$trigger"; then
        found=true
    fi
    for request in "$PORTAL_REQUEST_DIR/latency-$mode/"*; do
        [[ -f "$request" ]] || continue
        id=${request##*/}
        if [[ ! "$id" =~ ^[A-Za-z0-9-]{1,80}$ ]] ||
           [[ -f "$claimed_dir/$id" ]] ||
           jq -e '.state == "success" or .state == "failed"' "$PORTAL_TASK_DIR/$id.json" >/dev/null 2>&1; then
            rm -f -- "$request"
        elif mv -- "$request" "$claimed_dir/$id"; then
            found=true
        fi
    done
    [[ "$found" == true ]]
}

publish_latency_tasks() {
    local snapshot="$1" claimed_dir="$2"
    local request id target
    for request in "$claimed_dir/"*; do
        [[ -f "$request" ]] || continue
        id=${request##*/}
        target="$PORTAL_TASK_DIR/$id.json"
        jq --arg id "$id" '. + {requestId: $id}' "$snapshot" > "$target.tmp" &&
            mv "$target.tmp" "$target" &&
            ensure_public_file_readable "$target" || return 1
    done
}

write_latency_snapshot() {
    local mode="$1" state="$2" message="$3" workdir="$4"
    local -a sites=("$workdir"/sites/*.json)
    jq -cs --arg mode "$mode" --arg state "$state" --arg message "$message" \
        --arg time "$(TZ=Asia/Shanghai date '+%Y-%m-%d %H:%M:%S')" \
        '{mode: $mode, state: $state, message: $message, checkedAtShanghai: $time,
          checkedAtEpoch: now, sites: .}' "${sites[@]}" < /dev/null > "$workdir/snapshot"
}

refresh_latency_cache() (
    local mode="$1" trigger target_file target_public probe_script workdir pid
    local count=-1 updated=false state=failed
    shopt -s nullglob
    local -a requests=("$PORTAL_REQUEST_DIR/latency-$mode/"*) sites=()
    if [[ "$mode" == router ]]; then
        trigger="$PORTAL_LATENCY_ROUTER_TRIGGER"
        target_file="$PORTAL_LATENCY_ROUTER_FILE"
        target_public="$PORTAL_LATENCY_ROUTER_PUBLIC"
        probe_script="$LATENCY_ROUTER_PROBE_SCRIPT"
    else
        trigger="$PORTAL_LATENCY_BROWSER_TRIGGER"
        target_file="$PORTAL_LATENCY_BROWSER_FILE"
        target_public="$PORTAL_LATENCY_BROWSER_PUBLIC"
        probe_script="$LATENCY_BROWSER_PROBE_SCRIPT"
    fi
    [[ -f "$trigger" || "${#requests[@]}" -gt 0 ]] || return 0
    workdir=$(mktemp -d "$TMP_DIR/latency.XXXXXX") || return 1
    trap 'rm -rf -- "$workdir"' EXIT
    mkdir "$workdir/requests" "$workdir/sites" || return 1
    claim_latency_requests "$mode" "$workdir/requests" "$trigger" || return 0

    CONNECTIVITY_PROXY= CONNECTIVITY_PROXY_USER= \
        CLASH_MIXED_PORT="$CLASH_MIXED_PORT" PROBE_CONFIG_FILE="$CONFIG_FILE" \
        timeout 8 "$probe_script" "$workdir/sites" &
    pid=$!
    while kill -0 "$pid" 2>/dev/null; do
        updated=false
        claim_latency_requests "$mode" "$workdir/requests" "$trigger" && updated=true
        sites=("$workdir"/sites/*.json)
        if [[ "${#sites[@]}" -ne "$count" || "$updated" == true ]]; then
            count=${#sites[@]}
            write_latency_snapshot "$mode" running "" "$workdir" &&
                publish_latency_tasks "$workdir/snapshot" "$workdir/requests" || break
        fi
        sleep 0.2
    done

    if wait "$pid"; then
        sites=("$workdir"/sites/*.json)
        if [[ "${#sites[@]}" -eq 4 ]] &&
           write_latency_snapshot "$mode" success "" "$workdir" &&
           cp "$workdir/snapshot" "$target_file.tmp" &&
           cp "$workdir/snapshot" "$target_public.tmp" &&
           mv "$target_file.tmp" "$target_file" &&
           mv "$target_public.tmp" "$target_public"; then
            ensure_public_file_readable "$target_public"
            state=success
        fi
    fi
    claim_latency_requests "$mode" "$workdir/requests" "$trigger" || true
    if [[ "$state" == failed ]]; then
        write_latency_snapshot "$mode" failed "延时检测失败，请重试。" "$workdir" || return 1
    fi
    publish_latency_tasks "$workdir/snapshot" "$workdir/requests"
)

watch_portal_latency() {
    while true; do
        # One batch at a time across both modes. Requests for its mode join the batch.
        refresh_latency_cache browser || log "Unable to publish direct latency results."
        refresh_latency_cache router || log "Unable to publish proxy latency results."
        sleep 1
    done
}
