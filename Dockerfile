# Dockerfile
FROM node:18-alpine

# Create app directory
WORKDIR /usr/src/drozellapi

# Copy package files and install

COPY package*.json ./
RUN npm install --production
RUN npm install pm2 -g

# Copy source code
COPY . .

# Expose the port your app runs on
EXPOSE 3000

# Start your app
CMD ["pm2-runtime", "src/server.js"]
