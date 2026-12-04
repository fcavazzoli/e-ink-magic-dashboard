import { readFileSync } from 'node:fs';
import type { Clock } from '@magicdashboard/types';
import type { TimeSync } from './time-sync.js';

export type SystemClockOptions = {
  timeSync: TimeSync;
  /** Default: `/proc/sys/kernel/random/boot_id`. */
  bootIdPath?: string;
  /** Default: `/proc/uptime`. */
  uptimePath?: string;
  /** A monotonic time of this process in ms (any origin). Default: `performance.now()`. */
  processMonotonicMs?: () => number;
  /** The wall-clock time in ms since the epoch. Default: `Date.now()`. */
  wallNowMs?: () => number;
};

const bootIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uptimePattern = /^(\d+(?:\.\d+)?)\s/;

/**
 * The real `Clock` (Linux). At creation it reads the boot id and the time since the system
 * boot (`/proc/uptime`) one time. After that, the monotonic time advances with the monotonic
 * time of the process, so `monotonicNow()` counts from the system boot and never jumps when
 * the wall-clock time changes (ADR-0005). A missing or malformed file fails at creation.
 */
export function createSystemClock(options: SystemClockOptions): Clock {
  const {
    timeSync,
    bootIdPath = '/proc/sys/kernel/random/boot_id',
    uptimePath = '/proc/uptime',
    processMonotonicMs = () => performance.now(),
    wallNowMs = () => Date.now(),
  } = options;

  const bootId = readBootId(bootIdPath);
  const uptimeMs = readUptimeMs(uptimePath);
  const anchorMs = processMonotonicMs();

  return {
    monotonicNow: () => Math.round(uptimeMs + (processMonotonicMs() - anchorMs)),
    wallNow: () => new Date(wallNowMs()),
    isWallTimeSynced: () => timeSync.isSynced(),
    bootId: () => bootId,
  };
}

function readText(filePath: string): string {
  try {
    return readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new Error(`Clock: cannot read ${filePath}`, { cause: error });
  }
}

function readBootId(filePath: string): string {
  const bootId = readText(filePath).trim();
  if (!bootIdPattern.test(bootId)) {
    throw new Error(`Clock: ${filePath} does not contain a boot id (UUID)`);
  }
  return bootId;
}

function readUptimeMs(filePath: string): number {
  const match = uptimePattern.exec(readText(filePath));
  if (match?.[1] === undefined) {
    throw new Error(`Clock: ${filePath} does not start with the seconds since the boot`);
  }
  return Math.round(Number(match[1]) * 1000);
}
