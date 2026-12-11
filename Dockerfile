# The Quill web app and its ciphertext store, in one Node process.
FROM node:22-bookworm-slim AS build
WORKDIR /repo
RUN npm install -g pnpm@12.11.2
COPY . .
RUN pnpm install --frozen-lockfile
RUN NEXT_STANDALONE=1 pnpm --filter "quill-*" build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=8080 QUILL_DATA_DIR=/data
COPY --from=build /repo/packages/quill-web/.next/standalone ./
COPY --from=build /repo/packages/quill-web/.next/static ./packages/quill-web/.next/static
EXPOSE 8080
# The volume is mounted as root: hand it to the unprivileged user, then drop to that user.
CMD ["sh", "-c", "mkdir -p /data && chown -R node:node /data && exec setpriv --reuid=node --regid=node --init-groups node packages/quill-web/server.js"]
