import * as ort from 'onnxruntime-web/wasm';
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = {wasm: new URL(wasm, self.location.href).href};
const size = 416;
const plane = size * size;
const input = new Float32Array(3 * plane);

// Official YOLOX-Tiny ONNX export expects letterboxed BGR pixels and emits
// offsets on three grids, with objectness and class scores after each box.
function decode(output, width, height) {
  const boxes = [];
  let index = 0;
  for (const stride of [8, 16, 32]) {
    const cells = size / stride;
    for (let cell = 0; cell < cells * cells; cell++, index += 85) {
      const confidence = output[index + 4] * output[index + 5];
      if (confidence < 0.14) continue;
      const w = Math.exp(output[index + 2]) * stride;
      const h = Math.exp(output[index + 3]) * stride;
      const x = (output[index] + cell % cells) * stride - w / 2;
      const y = (output[index + 1] + Math.floor(cell / cells)) * stride - h / 2;
      if (h < height * 0.095 || w > width * 0.45 || y + h < height * 0.32) continue;
      boxes.push({x, y, w, h, confidence});
    }
  }
  const people = [];
  for (const box of boxes.sort((a,b) => b.confidence - a.confidence)) {
    const duplicate = people.some(other => {
      const w = Math.min(box.x + box.w, other.x + other.w) - Math.max(box.x, other.x);
      const h = Math.min(box.y + box.h, other.y + other.h) - Math.max(box.y, other.y);
      const intersection = Math.max(0,w) * Math.max(0,h);
      return intersection > 0.52 * (box.w * box.h + other.w * other.h - intersection);
    });
    if (!duplicate) people.push(box);
  }
  return people;
}

// Coarse color histogram from the shirt, excluding most of the court and legs.
function shirt(box, pixels, width, height, top=.18, bottom=.47) {
  const bins = Array(9).fill(0);
  let count = 0;
  for (let y = Math.max(0,Math.floor(box.y + box.h * top)); y < Math.min(height,box.y + box.h * bottom); y++) {
    for (let x = Math.max(0,Math.floor(box.x + box.w * .3)); x < Math.min(width,box.x + box.w * .7); x++) {
      const i = 4 * (y * width + x);
      const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
      const high = Math.max(r,g,b);
      const spread = high - Math.min(r,g,b);
      // Bright fabric often takes a pale blue tint from the court lights.
      // Saturation is relative to brightness, including on a white jersey.
      if (spread < Math.max(26,high*.31)) bins[high < 75 ? 6 : high < 155 ? 7 : 8]++;
      else {
        const hue = high === r ? (g-b)/spread : high === g ? 2+(b-r)/spread : 4+(r-g)/spread;
        bins[(Math.round(hue)+6)%6]++;
      }
      count++;
    }
  }
  return bins.map(n => n / Math.max(count,1));
}

// A colour signature across shirt, shorts and lower legs. Kept on device.
function appearance(box,pixels,width,height) {
  return [[.16,.4],[.45,.64],[.72,.94]].flatMap(([top,bottom])=>
    shirt(box,pixels,width,height,top,bottom));
}

let model;
self.onmessage = async ({data}) => {
  try {
    if (!model) {
      model = await ort.InferenceSession.create('/yolox_tiny.onnx', {executionProviders:['wasm']});
      self.postMessage({ready:true});
      return;
    }
    const {width,height,data:pixels} = data;
    input.fill(114);
    for (let y=0; y<height; y++) {
      for (let x=0; x<width; x++) {
        const i = y * size + x;
        const src = (y * width + x) * 4;
        input[i] = pixels[src+2];
        input[plane+i] = pixels[src+1];
        input[2*plane+i] = pixels[src];
      }
    }
    const tensor = new ort.Tensor('float32',input,[1,3,size,size]);
    const output = await model.run({[model.inputNames[0]]:tensor});
    const boxes = decode(output[model.outputNames[0]].data,width,height);
    self.postMessage({people:boxes.map(box => ({
      confidence:box.confidence,
      frameHeight:box.h/height,
      rect:{x:box.x,y:box.y,width:box.w,height:box.h},
      x:(box.x + box.w/2)/width,
      y:Math.min(1,(box.y + box.h)/height),
      shirt:shirt(box,pixels,width,height),
      appearance:appearance(box,pixels,width,height)
    }))});
  } catch (error) {
    self.postMessage({error:error.message});
  }
};
