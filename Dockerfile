# syntax=docker/dockerfile:1

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY --from=deps /app/node_modules ./node_modules
COPY package.json server.js index.html styles.css game.js api-client.js ./
COPY api/src/lib ./api/src/lib

EXPOSE 3000
USER node

CMD ["node", "server.js"]
