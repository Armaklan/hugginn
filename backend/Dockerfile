FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3001 \
    DATA_DIR=/data
COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
RUN npm ci --omit=dev && npm cache clean --force
COPY backend ./backend
COPY shared ./shared
RUN mkdir -p /data && chown -R node:node /data
USER node
EXPOSE 3001
CMD ["node", "backend/src/index.js"]
