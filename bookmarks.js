// Store a still with each answer so later marker edits cannot change the evidence.
export function still(video, overlay) {
  const result = document.createElement('canvas');
  result.width = Math.min(800, video.videoWidth);
  result.height = Math.round(result.width * video.videoHeight / video.videoWidth);
  const ctx = result.getContext('2d');
  ctx.drawImage(video,0,0,result.width,result.height);
  ctx.drawImage(overlay,0,0,result.width,result.height);
  return result.toDataURL('image/jpeg',.8);
}

function openDatabase() {
  return new Promise((resolve,reject) => {
    const request = indexedDB.open('rally-lens-bookmarks',1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('answers',{keyPath:'id'});
      store.createIndex('match','match');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction(mode, operation) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve,reject) => {
      const tx = db.transaction('answers',mode);
      const request = operation(tx.objectStore('answers'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function button(label, action) {
  const element = document.createElement('button');
  element.textContent = label;
  element.onclick = action;
  return element;
}

export function bookmarkShelf({stamp,open,removed}) {
  const container = document.getElementById('cards');
  const info = document.getElementById('notesInfo');
  let currentMatch, revision = 0;
  function card(item) {
    const article = document.createElement('article');
    article.dataset.id = item.id;
    const image = document.createElement('img');
    image.src = item.image;
    image.alt = 'Formation at '+stamp(item.area.t);
    const jump = button('↗  '+stamp(item.area.t),() => open(item));
    jump.title = 'Open saved frame';
    const remove = button('Remove',async () => {
      if (!confirm('Remove this bookmark and its note?')) return;
      try {
        await transaction('readwrite',store => store.delete(item.id));
        removed(item.id);
        await refresh();
      } catch { info.textContent = 'Could not remove the bookmark.'; }
    });
    const actions = document.createElement('div');
    actions.className = 'response-actions';
    actions.append(jump, remove);
    const details = document.createElement('details');
    const question = document.createElement('summary');
    question.textContent = item.question;
    const answer = document.createElement('p');
    answer.textContent = item.answer;
    details.append(question, answer);
    const note = document.createElement('textarea');
    note.placeholder = 'Add your own note…';
    note.ariaLabel = 'Note at '+stamp(item.area.t);
    note.value = item.note || '';
    const state = document.createElement('small');
    state.role = 'status';
    note.oninput = async () => {
      const value = note.value;
      // Update only an existing item, so a late edit cannot recreate a deleted note.
      state.textContent = 'Saving…';
      try {
        await transaction('readwrite',store => {
          const request = store.get(item.id);
          request.onsuccess = () => {
            if (request.result) store.put({...request.result,note:value});
          };
          return request;
        });
        if (note.value === value) state.textContent = 'Note saved';
      } catch { state.textContent = 'Could not save this note. Check browser storage.'; }
    };
    article.append(image,actions,details,note,state);
    return article;
  }
  async function refresh() {
    const version = ++revision;
    const match = currentMatch;
    try {
      const items = await transaction('readonly',store => store.index('match').getAll(match));
      if (version !== revision) return;
      items.sort((a,b)=>a.area.t-b.area.t);
      // Reuse existing cards so saving another answer keeps comparisons open.
      const existing = new Map([...container.children].map(el=>[el.dataset.id,el]));
      container.replaceChildren(...items.map(item=>existing.get(item.id) || card(item)));
      info.textContent = items.length ? 'Saved in this browser. Expand questions to compare answers.' :
        'Bookmark an answer to keep its frame, formation and notes here.';
    } catch {
      if (version === revision) info.textContent = 'Unable to read bookmarks. Check browser storage.';
    }
  }
  return {
    load(key) {
      currentMatch = key;
      container.replaceChildren();
      document.getElementById('notes').hidden = false;
      refresh();
    },
    async add(item) {
      await transaction('readwrite',store => store.add(item));
      if (item.match === currentMatch) await refresh();
    }
  };
}
