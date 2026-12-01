FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production

# package-lock.json is nodig voor een reproduceerbare `npm ci`.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server ./server
COPY public ./public
COPY scripts ./scripts

# De app schrijft data/krabbel.db; geef de non-root user schrijfrechten.
RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3000}/healthz" > /dev/null || exit 1

CMD ["npm", "start"]
