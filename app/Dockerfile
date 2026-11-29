# Optional container for any host. Not needed for the demo: node server.js is enough.
FROM node:22-alpine
WORKDIR /srv
COPY app/ ./app/
COPY source/data/vireon-data/ ./source/data/vireon-data/
ENV PORT=3000
EXPOSE 3000
CMD ["node", "app/server.js"]
