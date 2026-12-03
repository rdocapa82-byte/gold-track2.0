const $ = id => document.getElementById(id);

let map, markers = [], routeLine = null;

function initMap() {
  if (map) return;

  map = L.map('map').setView([-14.2, -51.9], 4);

  L.tileLayer('https://tile.openstreetmap.de/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap'
  }).addTo(map);
}

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function localizarCidade(local) {
  if (!local) return null;

  try {
    const busca = encodeURIComponent(local + ', Brasil');
    const r = await fetch(
      `https://photon.komoot.io/api/?q=${busca}&limit=1`
    );

    if (!r.ok) return null;

    const d = await r.json();
    const item = d.features?.[0];

    if (!item) return null;

    const [longitude, latitude] = item.geometry.coordinates;
    return { latitude, longitude };
  } catch {
    return null;
  }
}

$('searchForm').onsubmit = async e => {
  e.preventDefault();

  const code = $('trackingCode').value.trim();

  $('result').classList.remove('hidden');
  $('codeTitle').textContent = code;
  $('status').textContent = 'Consultando…';
  $('events').textContent = 'Buscando movimentações…';

  try {
    const r = await fetch('/api/track/' + encodeURIComponent(code));
    const d = await r.json();

    if (!r.ok) throw Error(d.error);

    $('status').textContent = d.shipment.status;
    $('carrier').textContent = d.shipment.carrier || 'Não informada';

    $('eta').textContent = d.shipment.estimated_delivery
      ? new Date(d.shipment.estimated_delivery).toLocaleDateString('pt-BR')
      : 'Não informada';

    $('eventCount').textContent = d.events.length + ' eventos';

    $('events').innerHTML = d.events.length
      ? d.events.map(x => `
          <article class="event">
            <div class="dot"></div>
            <div>
              <strong>${esc(x.description)}</strong>
              <p>${esc(x.location || 'Local não informado')}</p>
              <time>${new Date(x.event_time).toLocaleString('pt-BR')}</time>
            </div>
          </article>
        `).join('')
      : '<p class="hint">Nenhum evento registrado.</p>';

    initMap();

    markers.forEach(m => map.removeLayer(m));
    markers = [];

    if (routeLine) {
      map.removeLayer(routeLine);
      routeLine = null;
    }

    const pontos = [];

    for (const evento of d.events) {
      let latitude = Number(evento.latitude);
      let longitude = Number(evento.longitude);

      if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        (latitude === 0 && longitude === 0)
      ) {
        const local = typeof evento.location === 'string'
          ? evento.location
          : evento.location?.city
            ? [
                evento.location.city,
                evento.location.state
              ].filter(Boolean).join(', ')
            : '';

        if (!local || local === 'Local não informado') continue;

        const encontrado = await localizarCidade(local);

        if (!encontrado) continue;

        latitude = encontrado.latitude;
        longitude = encontrado.longitude;

        await delay(1000);
      }

      const coordenadas = [latitude, longitude];

      const marcador = L.marker(coordenadas)
        .addTo(map)
        .bindPopup(`
          <strong>${esc(evento.description)}</strong>
          <br>
          ${esc(
            typeof evento.location === 'string'
              ? evento.location
              : evento.location?.city || 'Local informado pela transportadora'
          )}
          <br>
          <small>Local aproximado do evento</small>
        `);

      markers.push(marcador);
      pontos.push(coordenadas);
    }

    if (pontos.length >= 2) {
      routeLine = L.polyline(pontos, {
        color: '#d4af37',
        weight: 5,
        opacity: 0.9
      }).addTo(map);
    }

    if (pontos.length) {
      map.fitBounds(
        pontos.length === 1 ? [pontos[0], pontos[0]] : pontos,
        { padding: [30, 30] }
      );
    } else {
      map.setView([-14.2, -51.9], 4);
    }

    setTimeout(() => map.invalidateSize(), 100);

  } catch (err) {
    $('status').textContent = 'Sem dados disponíveis';
    $('events').innerHTML = `<p class="hint">${esc(err.message)}</p>`;

    initMap();
    setTimeout(() => map.invalidateSize(), 100);
  }
};

$('createShare').onclick = async () => {
  const out = $('shareResult');
  out.textContent = 'Criando link…';

  try {
    const r = await fetch('/api/gps/share', {
      method: 'POST'
    });

    const d = await r.json();

    if (!r.ok) throw Error(d.error);

    const viewer = d.share_url.replace(
      '/compartilhar.html?',
      '/gps.html?'
    );

    out.innerHTML = `
      Link para autorizar GPS:
      <a href="${d.share_url}">abrir</a>
      <br>
      Mapa para visualizar:
      <a href="${viewer}">abrir mapa</a>
    `;
  } catch (e) {
    out.textContent = e.message;
  }
};

// Avaliações GOLD TRACK
(()=>{
  const form=document.getElementById('reviewForm');
  if(!form)return;
  const stars=[...document.querySelectorAll('.review-stars button')];
  const comment=document.getElementById('reviewComment');
  const message=document.getElementById('reviewMessage');
  const list=document.getElementById('reviewList');
  let rating=0;

  function choose(value){
    rating=value;
    stars.forEach((b,i)=>{
      b.classList.toggle('selected',i<value);
      b.textContent=i<value?'★':'☆';
    });
  }
  stars.forEach(b=>b.addEventListener('click',()=>choose(Number(b.dataset.rating))));

  async function loadReviews(){
    try{
      const response=await fetch('/api/reviews');
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||'Falha ao carregar avaliações.');
      list.replaceChildren();
      if(!data.reviews.length){
        list.textContent='Ainda não há avaliações. Seja o primeiro!';
        return;
      }
      data.reviews.forEach(item=>{
        const card=document.createElement('article');
        card.className='review-card';
        const score=document.createElement('div');
        score.className='stars';
        score.textContent='★'.repeat(item.rating)+'☆'.repeat(5-item.rating);
        const text=document.createElement('p');
        text.textContent=item.comment;
        const date=document.createElement('small');
        date.textContent=new Date(item.created_at).toLocaleString('pt-BR');
        card.append(score,text,date);
        list.append(card);
      });
    }catch(error){list.textContent=error.message;}
  }

  form.addEventListener('submit',async event=>{
    event.preventDefault();
    message.textContent='';
    if(!rating){message.textContent='Escolha uma nota de 1 a 5 estrelas.';return;}
    const text=comment.value.trim();
    if(text.length<3){message.textContent='Escreva pelo menos 3 caracteres.';return;}
    const submit=form.querySelector('[type="submit"]');
    submit.disabled=true;
    try{
      const response=await fetch('/api/reviews',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({rating,comment:text})
      });
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||'Não foi possível enviar.');
      message.textContent='Avaliação enviada com sucesso!';
      form.reset();
      choose(0);
      await loadReviews();
    }catch(error){message.textContent=error.message;}
    finally{submit.disabled=false;}
  });
  loadReviews();
})();
