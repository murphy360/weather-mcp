# deps: every dependency, at / so a checkout mounted anywhere below resolves /node_modules.
FROM node:26-alpine AS deps
WORKDIR /
COPY package.json package-lock.json ./
RUN npm ci

# test: what CI runs the tests in (test-docker mounts the checkout at /src).
FROM deps AS test
ENV PATH=/node_modules/.bin:$PATH
WORKDIR /src
COPY . .

FROM deps AS build
WORKDIR /app
COPY tsconfig.json ./
COPY src ./src
RUN cp -r /node_modules /package.json /package-lock.json ./ && npm run build && npm prune --omit=dev

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production MCP_TRANSPORT=http PORT=8080 DATA_DIR=/data
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:${PORT}/healthz || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "dist/index.js"]
