FROM node:24-alpine AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --prod --filter @dp/server

FROM node:24-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATABASE_FILE=/data/app.db
WORKDIR /app/apps/server
RUN mkdir /data && chown node:node /data
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=deps /app/apps/server/node_modules ./node_modules
COPY apps/server/package.json ./
COPY apps/server/src ./src
USER node
VOLUME /data
EXPOSE 3000
CMD ["node", "src/main.ts"]
