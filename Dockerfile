# The bridge for an always-on home server. deploy/README.md shows how to run it.
FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY bridge ./bridge
COPY launcher ./launcher
COPY remote ./remote
ENV NODE_ENV=production GLASS_DATA=/data
# A number of its own, so the firewall in deploy/ can tell it from everything else on the server.
USER 8800:8800
EXPOSE 8800
HEALTHCHECK --interval=60s --timeout=5s --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:8800/').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "bridge/server.js"]
