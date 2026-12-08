# Pi coding agent, pinned, for local experiments with the router extension.
# Based on Pi's documented "plain Docker" recipe (docs/containerization.md), hardened:
# pinned versions, non-root user, no build context (nothing from the repo, no .env, is copied in).
FROM node:22.23.1-bookworm-slim

ARG PI_VERSION=1.8.0

RUN apt-get update \
  && apt-get install -y --no-install-recommends bash ca-certificates git ripgrep \
  && rm -rf /var/lib/apt/lists/*

# --ignore-scripts: do not run third-party install scripts (Pi docs do the same).
RUN npm install -g --ignore-scripts "@earendil-works/pi-coding-agent@${PI_VERSION}" \
  && npm cache clean --force

# The node image ships an unprivileged "node" user (uid 1000). Pi state lives in its home.
USER node
RUN mkdir -p /home/node/.pi/agent
WORKDIR /workspace

LABEL org.opencontainers.image.title="pi-router-dev" \
      io.pi.version="${PI_VERSION}"

ENTRYPOINT ["pi"]
