import mineflayer from 'mineflayer';
import { createServer } from 'http';
import pino from 'pino';
import { config } from 'dotenv';

config();

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  transport: {
    target: 'pino-pretty',
    options: {
      colorize: true,
      translateTime: 'SYS:standard',
      ignore: 'pid,hostname',
    },
  },
});

const SERVER_HOST = process.env.MINECRAFT_SERVER_HOST || 'localhost';
const SERVER_PORT = parseInt(process.env.MINECRAFT_SERVER_PORT || '25565');
const BOT_USERNAME = process.env.MINECRAFT_BOT_USERNAME || 'CircleBot';
const MINECRAFT_VERSION = process.env.MINECRAFT_VERSION || '1.21.10';
const HTTP_PORT = parseInt(process.env.PORT || '3000');

let bot: any = null;
let isConnected = false;
let reconnectTimeout: NodeJS.Timeout | null = null;
let movementInterval: NodeJS.Timeout | null = null;
let jumpInterval: NodeJS.Timeout | null = null;

const CIRCLE_RADIUS = 3;
const ROTATION_SPEED = 0.15;
const JUMP_INTERVAL = 800;

let currentYaw = 0;

function createBot() {
  logger.info(`Creating bot: ${BOT_USERNAME}`);
  logger.info(`Server: ${SERVER_HOST}:${SERVER_PORT}`);
  logger.info(`Version: ${MINECRAFT_VERSION}`);

  bot = mineflayer.createBot({
    host: SERVER_HOST,
    port: SERVER_PORT,
    username: BOT_USERNAME,
    version: MINECRAFT_VERSION,
    auth: 'offline',
  });

  bot.on('login', () => {
    logger.info(`Bot logged in as ${BOT_USERNAME}`);
  });

  bot.on('spawn', () => {
    logger.info('Bot spawned in the world');
    isConnected = true;
    
    const pos = bot.entity.position;
    logger.info(`Starting position: x=${pos.x.toFixed(2)}, z=${pos.z.toFixed(2)}`);
    
    currentYaw = bot.entity.yaw;
    startCircularMovement();
  });

  bot.on('kicked', (reason: string) => {
    logger.warn(`Bot was kicked: ${reason}`);
    isConnected = false;
    stopCircularMovement();
    scheduleReconnect();
  });

  bot.on('end', () => {
    logger.warn('Bot disconnected');
    isConnected = false;
    stopCircularMovement();
    scheduleReconnect();
  });

  bot.on('error', (err: Error) => {
    logger.error(`Bot error: ${err.message}`);
  });

  bot.on('death', () => {
    logger.warn('Bot died, respawning...');
    stopCircularMovement();
    setTimeout(() => {
      if (bot && isConnected) {
        currentYaw = bot.entity.yaw;
        startCircularMovement();
      }
    }, 2000);
  });
}

function startCircularMovement() {
  logger.info('Starting circular movement with jumping');
  
  if (movementInterval) {
    clearInterval(movementInterval);
    movementInterval = null;
    logger.info('Cleared previous movement interval');
  }

  if (jumpInterval) {
    clearInterval(jumpInterval);
    jumpInterval = null;
    logger.info('Cleared previous jump interval');
  }
  
  movementInterval = setInterval(() => {
    if (!bot || !isConnected) {
      return;
    }

    try {
      currentYaw += ROTATION_SPEED;
      if (currentYaw > Math.PI) {
        currentYaw -= Math.PI * 2;
      }
      
      bot.look(currentYaw, 0, true);
      
      bot.setControlState('forward', true);
      bot.setControlState('sprint', true);
    } catch (error) {
      logger.error(`Movement error: ${error}`);
    }
  }, 50);

  jumpInterval = setInterval(() => {
    if (!bot || !isConnected) {
      return;
    }

    try {
      if (bot.entity.onGround) {
        bot.setControlState('jump', true);
        setTimeout(() => {
          if (bot) {
            bot.setControlState('jump', false);
          }
        }, 150);
      }
    } catch (error) {
      logger.error(`Jump error: ${error}`);
    }
  }, JUMP_INTERVAL);
  
  logger.info('Circular movement: rotating while running forward');
}

function stopCircularMovement() {
  logger.info('Stopping circular movement');
  
  if (movementInterval) {
    clearInterval(movementInterval);
    movementInterval = null;
  }

  if (jumpInterval) {
    clearInterval(jumpInterval);
    jumpInterval = null;
  }

  if (bot) {
    try {
      bot.clearControlStates();
    } catch (error) {
      logger.error(`Error stopping movement: ${error}`);
    }
  }
}

function scheduleReconnect() {
  if (reconnectTimeout) {
    clearTimeout(reconnectTimeout);
  }

  logger.info('Scheduling reconnect in 5 seconds...');
  reconnectTimeout = setTimeout(() => {
    createBot();
  }, 5000);
}

const healthServer = createServer((req, res) => {
  if (req.url === '/health') {
    const status = isConnected ? 200 : 503;
    const healthData = {
      status: isConnected ? 'connected' : 'disconnected',
      bot: BOT_USERNAME,
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      movement: movementInterval ? 'active' : 'inactive',
    };

    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(healthData, null, 2));
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  }
});

healthServer.listen(HTTP_PORT, '0.0.0.0', () => {
  logger.info(`Health check server listening on port ${HTTP_PORT}`);
});

createBot();

process.on('SIGINT', () => {
  logger.info('Shutting down gracefully...');
  stopCircularMovement();
  if (bot) {
    bot.quit();
  }
  process.exit(0);
});
