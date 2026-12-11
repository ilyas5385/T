import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'node:path';
import { MealBotEngine } from './server/bookingEngine';

const PORT = 3000;
const engine = new MealBotEngine();
engine.startScheduler();

async function start() {
  const app = express();
  app.use(express.json());

  app.get('/api/state', (_req, res) => {
    res.json(engine.getState());
  });

  app.get('/api/tasks', (_req, res) => {
    res.json({ tasks: engine.getTasks() });
  });

  app.post('/api/login', async (req, res) => {
    try {
      const { username, password, demoMode } = req.body ?? {};
      const state = await engine.login(String(username ?? ''), String(password ?? ''), Boolean(demoMode));
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || 'فشل الاتصال' });
    }
  });

  app.post('/api/logout', (_req, res) => {
    res.json(engine.logout());
  });

  app.post('/api/depots/refresh', async (_req, res) => {
    try {
      const state = await engine.refreshDepots();
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || 'فشل التحديث' });
    }
  });

  app.put('/api/schedule', (req, res) => {
    try {
      const state = engine.updateSchedule(req.body?.schedule);
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || 'تعذّر حفظ الجدول' });
    }
  });

  app.post('/api/auto', (req, res) => {
    try {
      const state = engine.setAuto(Boolean(req.body?.enabled));
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || 'تعذّر تغيير الحالة' });
    }
  });

  app.post('/api/time', (req, res) => {
    try {
      const state = engine.setTime(Number(req.body?.hour), Number(req.body?.minute));
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || 'تعذّر تعديل الوقت' });
    }
  });

  app.post('/api/policy', (req, res) => {
    const state = engine.setOnouLastWriteWins(Boolean(req.body?.onouLastWriteWins));
    res.json(state);
  });

  app.post('/api/book-now', async (_req, res) => {
    try {
      const state = await engine.runEngine(false, true);
      res.json(state);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'فشل التنفيذ' });
    }
  });

  app.post('/api/tasks/:id/reset', (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    const tasks = engine.resetTask(id);
    res.json({ tasks });
  });

  app.get('/api/download/android-v19', (_req, res) => {
    const zipPath = path.resolve(process.cwd(), 'public', 'MealBot-v1_19.zip');
    res.download(zipPath, 'MealBot-v1_19.zip');
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MealBot server listening on http://0.0.0.0:${PORT}`);
  });
}

start().catch((err) => {
  console.error(err);
  process.exit(1);
});
