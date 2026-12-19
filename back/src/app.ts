import express, { type Express, type Request, type Response, type NextFunction } from 'express'
import cors from 'cors'
import cookieParser from 'cookie-parser'
import passport from './config/passport.js'
import apiRouter from './routes/index.js'
import { csrfProtection } from './middlwares/csrf.js'
import swaggerUi from 'swagger-ui-express';
import { swaggerSpec } from './config/swagger';
import { uploadsRoot } from './lib/uploads';

const app: Express = express()

app.use(cors())
const keepRawBody = (req: any, _res: unknown, buf: Buffer) => {
  req.rawBody = buf;
};
// Voice notes and photos come inside the JSON. docker-compose.yml makes OpenWA leave out files that do not fit.
app.use('/whatsapp/webhook', express.json({ limit: '25mb', verify: keepRawBody }));
app.use(express.json({ verify: keepRawBody }));
app.use(cookieParser())
app.use(passport.initialize())
app.use(csrfProtection)

app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

app.get('/api-docs.json', (req, res) => {
  res.json(swaggerSpec);
});


app.get('/health', (_req, res) => {
  res.json({ status: 'ok man', timestamp: new Date().toISOString() })
})

app.use('/uploads', express.static(uploadsRoot()));
app.use('/', apiRouter)

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[Error]', err.message || err);
  res.status(err.status || 500).json({ message: err.message || 'Internal server error' });
});


export { app }
