# syntax=docker/dockerfile:1.7@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e
#
# The armv7 container of cards 0.7 and 1.39 [PROPOSED, ADR-0018]: Debian trixie armhf (the glibc
# of Raspberry Pi OS Trixie, ADR-0010) with the official Node 22 `linux-armv7l` binary. Docker
# runs it on a different computer with QEMU emulation (`--platform linux/arm/v7`).
#
# Three targets:
#   runtime  Debian + Node only, as on the Pi. `pnpm artifact:armv7:check` starts the artifact here.
#   build    runtime + pnpm. `pnpm artifact:armv7` installs the production
#            dependencies of the server here, so the armv7 optional native binaries come in.
#   systemd  runtime + systemd as PID 1 and the groups `spi` and `gpio` (Raspberry Pi OS has
#            them). `pnpm install:check` (card 1.41) installs and rolls back releases here.
#
# Pins: the Dockerfile frontend and the base image by the digest of their index; Node by version
# and by the SHA-256 of the tarball from https://nodejs.org/dist/v22.22.3/SHASUMS256.txt; pnpm by
# version (the version of `packageManager` of the root `package.json`) and by the SHA-256 of its
# npm tarball (the same file as the `sha512` integrity of the registry).
# `tests/artifact-recipe.test.ts` checks the pins, and that the Node and pnpm versions are the
# versions of `.nvmrc` and `packageManager`.

FROM arm32v7/debian:trixie-slim@sha256:4f1f97a1dd7f86199f8e9506671c1e2e876e9d3f7f9ea536e909249b0219f1d3 AS runtime

ARG NODE_VERSION=22.22.3
ARG NODE_SHA256=18fbe1bfdd42045af15f02256ae3e59490d1b9ff93dfc27a223acc2c92740250

# The Node binary needs `libatomic.so.1`, which the slim image does not have (on the Pi:
# docs/hardware/checklist.md, item 2).
RUN apt-get update \
 && apt-get install -y --no-install-recommends libatomic1 \
 && rm -rf /var/lib/apt/lists/*

# `ADD --checksum` stops the build when the SHA-256 of the download is different.
ADD --checksum=sha256:${NODE_SHA256} https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-armv7l.tar.gz /tmp/node.tar.gz
RUN tar -xzf /tmp/node.tar.gz -C /usr/local --strip-components=1 --no-same-owner \
      --exclude=CHANGELOG.md --exclude=LICENSE --exclude=README.md \
 && rm /tmp/node.tar.gz \
 && node --version

FROM runtime AS build

ARG PNPM_VERSION=11.29.0
ARG PNPM_SHA256=2910b640d6504f682a11b4b3bca9668ff812d41dd7a23cd1596944c44214db71

# The pnpm package has no dependencies (its code is bundled), so `npm install` of the verified
# tarball does not download other packages.
ADD --checksum=sha256:${PNPM_SHA256} https://registry.npmjs.org/pnpm/-/pnpm-${PNPM_VERSION}.tgz /tmp/pnpm.tgz
RUN npm install --global --no-audit --no-fund /tmp/pnpm.tgz \
 && rm /tmp/pnpm.tgz \
 && test "$(pnpm --version)" = "${PNPM_VERSION}"

FROM runtime AS systemd

# systemd from the Debian archive (the trixie package on the build day, as libatomic1). The
# container units that cannot work in a container are masked, so the system reaches
# "running" or "degraded" fast. The groups get the next free system gids, as on the Pi.
RUN apt-get update \
 && apt-get install -y --no-install-recommends systemd systemd-sysv \
 && rm -rf /var/lib/apt/lists/* \
 && systemctl mask getty.target console-getty.service systemd-modules-load.service systemd-sysctl.service proc-sys-fs-binfmt_misc.automount \
 && groupadd --system spi \
 && groupadd --system gpio

# systemd stops on SIGRTMIN+3 (`docker stop` and `docker restart`).
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
