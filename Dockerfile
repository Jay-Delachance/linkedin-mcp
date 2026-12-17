FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY tsconfig.json ./
COPY src ./src
COPY style.md ./
RUN npm run build

# Dossier data monté en volume
RUN mkdir -p data

EXPOSE 3000

CMD ["node", "dist/http.js"]
