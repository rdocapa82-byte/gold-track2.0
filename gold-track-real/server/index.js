import "dotenv/config";
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = express();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT || 3000);

app.set('trust proxy', 1);

const ready = !!(
  process.env.SUPABASE_URL &&
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const db = ready
  ? createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { persistSession: false } }
    )
  : null;

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '30kb' }));

app.use('/api/', rateLimit({
  windowMs: 60000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false
}));

app.use(express.static(path.join(root, 'public')));

const clean = v =>
  String(v || '').trim()
    .replace(/[^a-zA-Z0-9-]/g, '')
    .slice(0, 64);

const noDb = res => res.status(503).json({
  error: 'Banco ainda não configurado. Siga o README para configurar o Supabase.'
});

app.get('/api/health', (_q, r) => {
  r.json({
    ok: true,
    database: ready ? 'configured' : 'not-configured'
  });
});

// CONSULTA SHOPEE PELO PACOTEVICIO
app.get('/api/track/:code', async (q, r) => {
  r.set('X-Gold-Track-Route', 'pacotevicio-v2');
  r.set('Cache-Control', 'no-store');

  const code = clean(q.params.code);

  console.log('GOLD TRACK: ENTROU NA ROTA NOVA:', code);

  if (code.length < 5 || code.length > 40) {
    return r.status(400).json({
      error: 'Digite um código válido.'
    });
  }

  const apiKey = process.env.PACOTEVICIO_API_KEY;

  if (!apiKey) {
    console.error('PACOTEVICIO_API_KEY não encontrada.');

    return r.status(503).json({
      error: 'API de rastreamento não configurada.'
    });
  }

  try {
    const response = await fetch(
      `https://api.pacotevicio.dev/v1/track/shopee/${encodeURIComponent(code)}`,
      {
        headers: {
          'X-API-Key': apiKey,
          'Accept': 'application/json'
        },
        signal: AbortSignal.timeout(35000)
      }
    );

    const data = await response.json().catch(() => ({}));

    console.log('GOLD TRACK: RESPOSTA PACOTEVICIO:', response.status);

    if (!response.ok) {
      return r.status(response.status).json({
        error: data.message || data.error ||
          'Não foi possível consultar esta encomenda.',
        source: 'pacotevicio'
      });
    }

    const estimate = data.estimated_delivery;
    let estimatedDelivery = null;

    if (estimate?.type === 'range') {
      estimatedDelivery =
        `${estimate.from_date} a ${estimate.to_date}`;
    } else if (estimate?.from_date) {
      estimatedDelivery = estimate.from_date;
    } else if (data.estimated_delivery_date) {
      estimatedDelivery = data.estimated_delivery_date;
    }

    const events = (data.events || []).map(event => {
      const loc = event.location || event.destination;

      return {
        description: event.description || event.status || 'Atualização',
        status: event.status || 'unknown',
        location: loc
          ? [
              loc.facility,
              loc.city,
              loc.state,
              loc.country
            ].filter(Boolean).join(', ')
          : null,
        event_time: event.timestamp || null,
        latitude: null,
        longitude: null
      };
    });

    return r.json({
      shipment: {
        tracking_code: data.tracking_code || code,
        carrier: data.courier || 'shopee',
        status: data.status || 'Aguardando atualização',
        estimated_delivery: estimatedDelivery,
        updated_at: data.status_updated_at || null,
        origin: data.origin || null,
        destination: data.destination || null
      },
      events
    });

  } catch (error) {
    console.error('Erro PacoteVicio:', error.message);

    return r.status(502).json({
      error: 'Não foi possível acessar o serviço de rastreamento. Tente novamente.'
    });
  }
});

// CRIAR COMPARTILHAMENTO GPS
app.post('/api/gps/share', async (q, r) => {
  if (!db) return noDb(r);

  const token = randomBytes(24).toString('hex');

  const { error } = await db
    .from('gps_shares')
    .insert({ token, active: true });

  if (error) {
    console.error('Erro ao criar compartilhamento:', error.message);

    return r.status(500).json({
      error: 'Não foi possível criar link.'
    });
  }

  const base = process.env.PUBLIC_BASE_URL ||
    `${q.protocol}://${q.get('host')}`;

  r.json({
    token,
    share_url: `${base}/compartilhar.html?token=${token}`
  });
});

// RECEBER POSIÇÃO GPS
app.post('/api/gps/:token', async (q, r) => {
  if (!db) return noDb(r);

  const token = String(q.params.token || '');
  const { latitude, longitude, accuracy } = q.body || {};

  if (
    !/^[a-f0-9]{48}$/.test(token) ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return r.status(400).json({
      error: 'Localização inválida.'
    });
  }

  const { data: s } = await db
    .from('gps_shares')
    .select('active')
    .eq('token', token)
    .eq('active', true)
    .maybeSingle();

  if (!s) {
    return r.status(404).json({
      error: 'Compartilhamento encerrado.'
    });
  }

  const { error } = await db
    .from('gps_positions')
    .insert({
      token,
      latitude,
      longitude,
      accuracy: Number.isFinite(accuracy) ? accuracy : null
    });

  if (error) {
    console.error('Erro ao salvar GPS:', error.message);

    return r.status(500).json({
      error: 'Falha ao salvar GPS.'
    });
  }

  r.json({ ok: true });
});

// CONSULTAR POSIÇÃO GPS
app.get('/api/gps/:token', async (q, r) => {
  if (!db) return noDb(r);

  const token = String(q.params.token || '');

  if (!/^[a-f0-9]{48}$/.test(token)) {
    return r.status(400).json({
      error: 'Link inválido.'
    });
  }

  const { data: s } = await db
    .from('gps_shares')
    .select('active')
    .eq('token', token)
    .maybeSingle();

  if (!s?.active) {
    return r.status(404).json({
      error: 'Compartilhamento não encontrado.'
    });
  }

  const { data, error } = await db
    .from('gps_positions')
    .select('latitude,longitude,accuracy,recorded_at')
    .eq('token', token)
    .order('recorded_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    return r.status(500).json({
      error: 'Falha ao consultar GPS.'
    });
  }

  r.json({ position: data || null });
});

// RECEBER EVENTOS DE INTEGRAÇÕES AUTORIZADAS
app.post('/api/integrations/events', async (q, r) => {
  if (!db) return noDb(r);

  if (
    !process.env.TRACKING_WEBHOOK_SECRET ||
    q.get('x-webhook-secret') !== process.env.TRACKING_WEBHOOK_SECRET
  ) {
    return r.status(401).json({
      error: 'Não autorizado.'
    });
  }

  const b = q.body || {};
  const code = clean(b.tracking_code);

  if (!code || !b.status || !b.description || !b.event_time) {
    return r.status(400).json({
      error: 'Informe tracking_code, status, description e event_time.'
    });
  }

  const { error: u } = await db
    .from('shipments')
    .upsert({
      tracking_code: code,
      carrier: String(b.carrier || 'Transportadora').slice(0, 80),
      status: String(b.status).slice(0, 100),
      estimated_delivery: b.estimated_delivery || null,
      updated_at: new Date().toISOString()
    }, { onConflict: 'tracking_code' });

  if (u) {
    return r.status(500).json({
      error: 'Falha ao atualizar encomenda.'
    });
  }

  const { error } = await db
    .from('tracking_events')
    .insert({
      tracking_code: code,
      description: String(b.description).slice(0, 240),
      location_name: b.location
        ? String(b.location).slice(0, 160)
        : null,
      event_time: b.event_time,
      latitude: Number.isFinite(b.latitude) ? b.latitude : null,
      longitude: Number.isFinite(b.longitude) ? b.longitude : null
    });

  if (error) {
    return r.status(500).json({
      error: 'Falha ao salvar evento.'
    });
  }

  r.json({ ok: true });
});

app.get('/compartilhar.html', (_q, r) => {
  r.sendFile(path.join(root, 'public', 'compartilhar.html'));
});

app.get('/gps.html', (_q, r) => {
  r.sendFile(path.join(root, 'public', 'gps.html'));
});


// Avaliações públicas do site
app.get('/api/reviews', async (_q, r) => {
  if (!ready) return noDb(r);
  const { data, error } = await db
    .from('site_reviews')
    .select('id,rating,comment,created_at')
    .order('created_at', { ascending: false })
    .limit(30);
  if (error) {
    console.error('Erro ao buscar avaliações:', error.message);
    return r.status(500).json({ error: 'Falha ao carregar avaliações.' });
  }
  const { data: scores, error: scoreError } = await db
    .from('site_reviews')
    .select('rating');
  if (scoreError) {
    console.error('Erro ao calcular avaliações:', scoreError.message);
    return r.status(500).json({ error: 'Falha ao calcular a média.' });
  }
  const total = (scores || []).length;
  const average = total
    ? scores.reduce((sum, item) => sum + item.rating, 0) / total
    : 0;
  r.json({ reviews: data || [], total, average });
});

app.post('/api/reviews', async (q, r) => {
  if (!ready) return noDb(r);
  const rating = Number(q.body?.rating);
  const comment = typeof q.body?.comment === 'string' ? q.body.comment.trim() : '';
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return r.status(400).json({ error: 'Escolha uma nota de 1 a 5 estrelas.' });
  }
  if (comment.length < 3 || comment.length > 1000) {
    return r.status(400).json({ error: 'O comentário deve ter entre 3 e 1000 caracteres.' });
  }
  const { data, error } = await db
    .from('site_reviews')
    .insert({ rating, comment })
    .select('id,rating,comment,created_at')
    .single();
  if (error) {
    console.error('Erro ao salvar avaliação:', error.message);
    return r.status(500).json({ error: 'Não foi possível salvar sua avaliação.' });
  }
  r.status(201).json({ review: data });
});

app.get('/{*splat}', (_q, r) => {
  r.sendFile(path.join(root, 'public', 'index.html'));
});

app.listen(port, () => {
  console.log(`GOLD TRACK online na porta ${port}`);
});