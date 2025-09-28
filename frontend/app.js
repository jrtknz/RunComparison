const SERVER = ''; // same-origin; the server is serving this page


function toUnix(dateStr) {
  if (!dateStr) return undefined;
  return Math.floor(new Date(dateStr + 'T00:00:00').getTime() / 1000);
}

async function getStatus() {
  const res = await fetch(SERVER + '/api/status', { credentials: 'include' });
  if (!res.ok) throw new Error('Not authed');
  return res.json();
}

async function fetchAll(afterUnix, beforeUnix) {
  const params = new URLSearchParams();
  if (afterUnix) params.set('after', String(afterUnix));
  if (beforeUnix) params.set('before', String(beforeUnix));
  const url = SERVER + '/api/activities/all?' + params.toString();
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

function mi(meters) {
  return (Number(meters || 0) / 1609.34);
}

function fmt(d) {
  const dt = new Date(d);
  return dt.toLocaleString();
}

document.getElementById('connect').onclick = () => {
  window.location.href = SERVER + '/auth/start';
};

document.getElementById('status').onclick = async () => {
  const out = document.getElementById('out');
  const pill = document.getElementById('athlete');
  try {
    const s = await getStatus();
    out.textContent = JSON.stringify(s, null, 2);
    pill.textContent = 'athlete ' + (s.athlete && s.athlete.id ? s.athlete.id : '?');
    pill.classList.remove('muted');
  } catch (e) {
    out.textContent = 'Not authed yet. Click "Connect Strava".';
    pill.textContent = 'not authed';
    pill.classList.add('muted');
  }
};

document.getElementById('fetch').onclick = async () => {
  const after = toUnix(document.getElementById('after').value);
  const before = toUnix(document.getElementById('before').value);
  const out = document.getElementById('out');
  const count = document.getElementById('count');
  out.textContent = '// loading...';
  try {
    const arr = await fetchAll(after, before);
    count.textContent = String(arr.length);
    const preview = arr.slice(0, 10).map(a => ({
      id: a.id,
      name: a.name,
      type: a.type,
      start_date_local: a.start_date_local,
      distance_mi: Number(mi(a.distance).toFixed(2)),
    }));
    out.textContent = JSON.stringify(preview, null, 2);
  } catch (e) {
    out.textContent = 'Error: ' + e.message;
  }
};
