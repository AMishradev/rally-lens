// Keep inference off the player thread. Only one frame can be in flight.
let worker, loading, pending;
export function prepareDetector() {
  if (loading) return loading;
  loading = new Promise((resolve,reject) => {
    worker = new Worker(new URL('./detector.worker.js',import.meta.url), {type:'module'});
    const fail = error => {
      worker.terminate();
      loading = null;
      reject(error);
      pending?.reject(error);
      pending = null;
    };
    worker.onerror = fail;
    worker.onmessage = ({data}) => {
      if (data.error) return fail(Error(data.error));
      if (data.ready) return resolve();
      pending.resolve(data.people);
      pending = null;
    };
    worker.postMessage({});
  });
  return loading;
}

const canvas = document.createElement('canvas');
const context = canvas.getContext('2d',{willReadFrequently:true});
export function detect(video) {
  const scale = 416 / Math.max(video.videoWidth,video.videoHeight);
  const w = Math.max(1,Math.round(video.videoWidth*scale));
  const h = Math.max(1,Math.round(video.videoHeight*scale));
  canvas.width = w;
  canvas.height = h;
  context.drawImage(video,0,0,w,h);
  const pixels = context.getImageData(0,0,w,h);
  return new Promise((resolve,reject) => {
    pending = {resolve,reject};
    worker.postMessage(pixels,[pixels.data.buffer]);
  });
}
