# Runs every library probe on Bloodwright. A crashed worker ends a run, so resume after each crash with finished probes skipped.
B=~/repos/bloodwright/packages/bloodwright; O=/tmp/bw.ndjson; rm -f $O /tmp/bw.crash; touch $O
for f in actions finders page context matchers; do
  for i in $(seq 1 60); do
    python3 -c "
import json
print('\n'.join({json.loads(l)['id'] for l in open('$O')}))" > /tmp/bw.done
    b=$(wc -l < $O)
    PROBE_OUT=$O PROBE_DONE=/tmp/bw.done timeout 280 node $B/cli.js test -c bw.config.mjs --executable-path ~/.local/bin/google-chrome lib/$f.spec.mjs > bw.$f.$i.log 2>&1; rc=$?
    a=$(wc -l < $O); echo "$f run $i rc=$rc new=$((a-b))"
    grep -q "worker exited\|No tests" bw.$f.$i.log && echo "$f $i $(grep -m1 'worker exited\|No tests' bw.$f.$i.log)" >> /tmp/bw.crash
    [ $a = $b ] && break
    [ $rc -lt 124 ] && ! grep -q "worker exited" bw.$f.$i.log && break
  done
done; echo DONE
