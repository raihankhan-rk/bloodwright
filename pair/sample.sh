while :; do
  echo "@ $(date +%s.%N | cut -c1-14) io[$(head -1 /proc/pressure/io | cut -d' ' -f2)] cpu[$(head -1 /proc/pressure/cpu | cut -d' ' -f2)] sectors_read=$(awk '$3 ~ /^(sd[a-z]|nvme[0-9]n[0-9])$/{s+=$6} END{print s}' /proc/diskstats) cached=$(awk '/^Cached/{print $2}' /proc/meminfo)"
  ps -eo pid,etimes,stat,wchan:22,args --no-headers | grep -E 'chrome|cli\.js|daemon' | grep -v grep | cut -c1-150 | head -12
  sleep 1
done
