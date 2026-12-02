FROM node:24-alpine

WORKDIR /app
COPY background-worker.mjs /app/background-worker.mjs

USER node
CMD ["node", "background-worker.mjs"]
