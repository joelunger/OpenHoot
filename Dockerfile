FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY server.js ./
COPY public ./public
COPY data ./data
RUN chown -R node:node data
USER node
EXPOSE 3000
CMD ["node", "server.js"]
