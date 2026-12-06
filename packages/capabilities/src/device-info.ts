import { z } from 'zod';
import { defineCapability } from './capability.js';

// The state of this device, for the system screens (architecture §6, "First boot"; card 1.26).
// The system provider of the server fills it without an external network. It has no secret and
// no field other than the schema of the plan note: no MAC address, no Wi-Fi name, no uptime.
// A new capability: it waits for the review of the maintainer (AGENTS.md, ADR-0011).
export const deviceInfo = defineCapability({
  id: 'device.info',
  query: z.object({}),
  data: z.object({
    hostname: z.string().min(1).describe('The host name of the device (os.hostname).'),
    ips: z.array(z.string().min(1)).describe('The IPv4 and IPv6 addresses of the device on the LAN, with no loopback and no link-local address.'),
    adminUrl: z.string().min(1).describe('The URL of the editor (the administration page) on the LAN.'),
    version: z.string().min(1).describe('The version of the server.'),
    network: z.object({ online: z.boolean() }).describe('Can the device get to the network now?'),
    clock: z.object({ synced: z.boolean() }).describe('Is the wall-clock time synchronized? The Pi has no hardware clock.'),
  }),
  examples: {
    full: {
      hostname: 'magicdashboard',
      // Addresses of the documentation ranges (RFC 5737, RFC 3849), not of a real device.
      ips: ['192.0.2.24', '198.51.100.7', '2001:db8::24'],
      adminUrl: 'http://magicdashboard.local:8080/',
      version: '1.0.0',
      network: { online: true },
      clock: { synced: true },
    },
    minimal: {
      hostname: 'pi',
      ips: [],
      adminUrl: 'http://pi.local/',
      version: '0.0.0',
      network: { online: false },
      clock: { synced: false },
    },
  },
});
