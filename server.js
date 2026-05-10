const express = require('express');
const app = express();
app.use(express.json());

const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY;
const GHL_TOKEN = process.env.GHL_TOKEN;
const PORT = process.env.PORT || 3000;

// --- Prompt per ogni fase del funnel ---
const prompts = {
  nuovo_lead: (d) => `
Sei l'assistente di Sblocco Immobiliare, agenzia italiana di property management con 50+ immobili gestiti.
Scrivi una email di benvenuto calorosa e professionale in italiano per un nuovo proprietario interessato.

Dati del proprietario:
- Nome: ${d.nome}
- Città immobile: ${d.citta || 'non specificata'}
- Tipologia: ${d.tipologia || 'non specificata'}
- Superficie: ${d.mq ? d.mq + ' mq' : 'non specificata'}

Tono: diretto, umano, entusiasta ma non esagerato. Max 150 parole.
Firma: Federico e il team — Sblocco Immobiliare
NON usare emoji. Inizia direttamente con "Ciao ${d.nome},"
`,

  follow_up: (d) => `
Sei l'assistente di Sblocco Immobiliare.
Scrivi una email di follow-up dopo la prima chiamata con il proprietario.
Menziona che alleghiamo la bozza contratto. Tono professionale e rassicurante.

Nome: ${d.nome}
Città: ${d.citta || 'non specificata'}
Note chiamata: ${d.note || 'chiamata andata bene, interessato'}

Max 180 parole. Firma: Federico — Sblocco Immobiliare
NON usare emoji. Inizia con "Ciao ${d.nome},"
`,

  chiusura_si: (d) => `
Sei l'assistente di Sblocco Immobiliare.
Scrivi una email di benvenuto ufficiale — il proprietario ha firmato il contratto.
Tono: caldo, entusiasta, rassicurante. Spiega i prossimi passi concreti.

Nome: ${d.nome}
Città: ${d.citta || 'non specificata'}

Max 200 parole. Firma: Federico e Amin — Sblocco Immobiliare
NON usare emoji. Inizia con "Ciao ${d.nome},"
`,

  chiusura_no: (d) => `
Sei l'assistente di Sblocco Immobiliare.
Scrivi una email delicata per comunicare che non possiamo gestire l'immobile in questo momento.
Tono: rispettoso, aperto a future collaborazioni. NON essere freddo.

Nome: ${d.nome}
Motivo (opzionale): ${d.motivo || 'capacità operativa attuale'}

Max 150 parole. Firma: Federico — Sblocco Immobiliare
NON usare emoji. Inizia con "Ciao ${d.nome},"
`
};

// --- Chiama Claude ---
async function callClaude(prompt) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': ANTHROPIC_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 600,
      messages: [{ role: 'user', content: prompt }]
    })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Errore Claude API');
  return data.content[0].text;
}

// --- Invia email via GHL ---
async function sendGHLEmail(contactId, locationId, subject, body) {
  const res = await fetch(`https://services.leadconnectorhq.com/conversations/messages/outbound`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${GHL_TOKEN}`,
      'Version': '2021-07-28',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      type: 'Email',
      contactId,
      locationId,
      subject,
      body,
      html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.7;color:#222">${body.replace(/\n/g,'<br>')}</div>`
    })
  });
  return res.json();
}

// --- Route principale: riceve webhook da GHL ---
app.post('/webhook/ghl', async (req, res) => {
  try {
    const { type, contactId, locationId, customData } = req.body;

    const d = {
      nome: customData?.firstName || req.body.firstName || 'Proprietario',
      citta: customData?.citta_immobile || '',
      tipologia: customData?.tipologia_immobile || '',
      mq: customData?.superficie_mq || '',
      note: customData?.note || '',
      motivo: customData?.motivo || ''
    };

    const tipoFase = type || 'nuovo_lead';
    const promptFn = prompts[tipoFase];
    if (!promptFn) return res.status(400).json({ error: 'Tipo non riconosciuto: '+tipoFase });

    const emailBody = await callClaude(promptFn(d));

    const subjects = {
      nuovo_lead: `Abbiamo ricevuto la tua richiesta, ${d.nome}`,
      follow_up: `Come promesso — ecco la bozza di contratto`,
      chiusura_si: `Benvenuto ufficialmente, ${d.nome}!`,
      chiusura_no: `Un aggiornamento sul tuo immobile`
    };

    if (contactId && locationId) {
      await sendGHLEmail(contactId, locationId, subjects[tipoFase], emailBody);
    }

    res.json({ ok: true, fase: tipoFase, email: emailBody });

  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

// --- Route di test ---
app.post('/test', async (req, res) => {
  try {
    const d = req.body || { nome: 'Mario', citta: 'Milano', tipologia: 'Bilocale', mq: 65 };
    const fase = req.query.fase || 'nuovo_lead';
    const testo = await callClaude(prompts[fase](d));
    res.json({ ok: true, fase, testo });
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/', (req, res) => res.json({ status: 'ok', service: 'GHL-Claude Bridge — Sblocco Immobiliare' }));

app.listen(PORT, () => console.log(`Server avviato su porta ${PORT}`));
