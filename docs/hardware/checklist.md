# Hardware checklist

Manual checks on the Raspberry Pi that tests on the PC cannot do. Card 3.3 of the [plan](../plan.md) makes this the checklist for each release. Each card that adds an item gives the card number.

| # | Check | How to do it | Expected result | Card |
|---|---|---|---|---|
| 1 | The server uses the kernel boot id, and the boot id does not change when the process restarts | Run `cat /proc/sys/kernel/random/boot_id`. Write down the `bootId` that the server uses: from card 1.24, the `bootId` field of the start-up log line; before card 1.24, run `node --input-type=module -e "import('./dist/index.js').then((m) => { const c = m.createSystemClock({ timeSync: { isSynced: () => true } }); console.log(c.bootId(), c.monotonicNow()); })"` in `apps/server` (after `pnpm turbo build`), and run `cat /proc/uptime` immediately after. Restart the server process (not the Pi) and write down the server `bootId` again. Then reboot the Pi and do all the steps again | Before the reboot, the two server values are the same and equal to `/proc/sys/kernel/random/boot_id`. After the reboot, the server value is different and equal to the new `/proc/sys/kernel/random/boot_id`. `monotonicNow()` / 1000 is less than 1 s from the first number of `/proc/uptime`. Thus the cooldown continues after a restart of the process ([ADR-0005](../adr/0005-refresh-coordinator.md), start-up rule) | 1.5 |
