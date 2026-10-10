ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE} AS dependencies
WORKDIR /app/service
COPY service/package.json service/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM ${NODE_IMAGE} AS client
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/entry.js ./entry.js
RUN npm run build

FROM ${NODE_IMAGE}
ENV NODE_ENV=production PORT=8800
WORKDIR /app/service
COPY --from=dependencies --chown=node:node /app/service/node_modules ./node_modules
COPY --chown=node:node service/package.json ./package.json
COPY --chown=node:node service/src ./src
COPY --chown=node:node service/migrations ./migrations
COPY --chown=node:node public /app/public
COPY --from=client --chown=node:node /app/public/oidc-client.js /app/public/oidc-client.js
COPY --chown=node:node lib /app/lib
COPY --chown=node:node native-profile.json protocol.mjs /app/
COPY --chown=node:node operations/entrypoint.mjs /app/operations/entrypoint.mjs
USER node
EXPOSE 8800
HEALTHCHECK --interval=20s --timeout=5s --start-period=20s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8800)+'/readyz',{signal:AbortSignal.timeout(4000)}).then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
ENTRYPOINT ["node", "/app/operations/entrypoint.mjs"]
CMD ["serve"]
