FROM postgres:17-bookworm AS postgres-client

FROM node:24-slim AS build

WORKDIR /app/backend

COPY package*.json ./
RUN npm ci --no-audit

COPY tsconfig*.json eslint.config.js ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --no-audit

FROM node:24-slim AS runtime

ENV NODE_ENV=production
WORKDIR /app/backend

# Bootstrap HTTPS with the public CA roots bundled in the official Node image.
# The installed ca-certificates package supplies the runtime trust store.
RUN node -e "require('node:fs').writeFileSync('/tmp/cogentia-apt-ca.pem', require('node:tls').rootCertificates.join('\n'))" \
  && sed -i 's|http://deb.debian.org/|https://deb.debian.org/|g' /etc/apt/sources.list.d/debian.sources \
  && apt-get -o Acquire::ForceIPv4=true -o Acquire::Retries=3 -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 -o Acquire::https::CAInfo=/tmp/cogentia-apt-ca.pem update \
  && apt-get -o Acquire::ForceIPv4=true -o Acquire::Retries=3 -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 -o Acquire::https::CAInfo=/tmp/cogentia-apt-ca.pem install -y --no-install-recommends ca-certificates postgresql-client \
  && rm -rf /var/lib/apt/lists/* /tmp/cogentia-apt-ca.pem

COPY --from=postgres-client /usr/lib/postgresql/17/bin/pg_restore /usr/local/bin/pg_restore

COPY --from=build /app/backend/node_modules ./node_modules
COPY --from=build /app/backend/package*.json ./
COPY --from=build /app/backend/dist ./dist
COPY scripts ./scripts

ARG COGENTIA_RELEASE_SHA=local
LABEL org.opencontainers.image.revision=$COGENTIA_RELEASE_SHA
RUN printf '%s\n' "$COGENTIA_RELEASE_SHA" > /app/backend/.cogentia-release-sha

EXPOSE 8787
CMD ["node", "dist/src/server.js"]
