FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
# BODY_SIZE_LIMIT: a firmware upload for the wall scanner is ~2.5 MB (the default is 512 kB).
ENV NODE_ENV=production PORT=5190 HOST=0.0.0.0 DATA_DIR=/data BODY_SIZE_LIMIT=10M
COPY --from=build /app/build ./build
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./
VOLUME /data
EXPOSE 5190
CMD ["node", "--disable-warning=ExperimentalWarning", "build/index.js"]
