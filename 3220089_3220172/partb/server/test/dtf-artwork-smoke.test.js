import test from "node:test";
import assert from "node:assert/strict";
import { createCanvas, loadImage } from "canvas";
import { generatePrintSheet } from "../src/utils/generatePrintSheet.js";
import { generateDtfComponentArtwork } from "../src/utils/generateDtfComponent.js";
import { makeSkanareWordmark, resolveNeckPrintAsset } from "../src/utils/printArtworkAssets.js";
import fs from "node:fs";

test("neck with selected size is a single 6cm print",async()=>{
  for(const size of ["S","M","L","XL","2XL"]){
    const image=await loadImage(await generateDtfComponentArtwork({type:"neck",color:"white",size}));
    assert.equal(image.width,Math.round(6/2.54*300));
    assert.ok(image.height>150);
  }
});
test("standalone size, slogan and SKANARE logo generate on transparent PNG backgrounds",async()=>{
  const cases=[
    {type:"logo",color:"black"},
    {type:"size",color:"white",size:"XXL"},
    {type:"text",color:"black",text:"SCAN TO DISCOVER"},
  ];
  for(const spec of cases){
    const bytes=await generateDtfComponentArtwork(spec);
    assert.ok(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));
    const img=await loadImage(bytes);
    assert.ok(img.width>20 && img.height>20, "artwork must contain positive visible ink");
  }
});
test("A3 XXL (previously missing label asset) renders 300DPI side-by-side neck/logo",async()=>{
  const qr=createCanvas(64,64);
  const ctx=qr.getContext("2d");
  ctx.fillStyle="#000";ctx.fillRect(6,6,52,52);
  const png=await generatePrintSheet({qrBuffer:qr.toBuffer("image/png"),shirtColor:"White",shirtSize:"XXL"});
  const image=await loadImage(png);
  assert.equal(image.width,3508);
  assert.equal(image.height,4961);
  assert.ok(png.length>10000);
});

test("real stock-generated QR artwork fits full A3 for each common design",async()=>{
  const { generatePrintQrImage }=await import("../src/utils/generatePrintQrImage.js");
  for(const shirtColor of ["White","Black"]){
    for(const shirtSize of ["S","L"]){
      const ink=shirtColor==="Black"?"#ffffff":"#000000";
      const qr=await generatePrintQrImage("https://go.skanare.com/jBJQ3J",{
        qrColor:ink,textColor:ink,textPrint:"SCAN TO DISCOVER",
        textPosition:"bottom",size:3540,
      });
      const bytes=await generatePrintSheet({qrBuffer:qr,shirtColor,shirtSize});
      const image=await loadImage(bytes);
      assert.equal(image.width,3508);
      assert.equal(image.height,4961);
    }
  }
});

test("SKANARE print logo generated from text in black or white, independent of client/public logo PNG",async()=>{
  for(const color of ["white","black"]){
    const bytes=makeSkanareWordmark(color,7);
    const image=await loadImage(bytes);
    assert.equal(image.width,Math.round(7/2.54*300));
    assert.ok(image.height>100);
    assert.ok(bytes.length>1000);
  }
});
test("neck labels resolve without process.cwd paths and packaging includes each variant",()=>{
  for(const color of ["black","white"]){
    for(const size of ["s","m","l","xl"]){
      const file=resolveNeckPrintAsset(color,size);
      assert.equal(fs.existsSync(file),true);
    }
  }
});

test("brand slogans keep the intended two lines on print QR artwork",async()=>{
  const { generatePrintQrImage }=await import("../src/utils/generatePrintQrImage.js");
  for (const phrase of ["SCAN TO DISCOVER","WANNA RIDE WITH ME"]) {
    const qr=await generatePrintQrImage("https://go.skanare.com/TEST-QR",{
      qrColor:"#000000",textPrint:phrase,size:1200,
    });
    const img=await loadImage(qr);
    assert.ok(img.height>img.width,"two-line QR print must be taller than wide");
  }
});

test("DTF standalone component sizing follows the A3 print proportions", async () => {
  const { cropDtfRegion } = await import("../src/utils/generateDtfComponent.js");
  for (const ink of ["white", "black"]) {
    const logo = await loadImage(await generateDtfComponentArtwork({ type: "logo", color: ink }));
    const neck = await loadImage(await generateDtfComponentArtwork({ type: "neck", color: ink, size: "L" }));
    assert.equal(logo.width, Math.round(7 / 2.54 * 300));
    assert.equal(neck.width, Math.round(6 / 2.54 * 300));
    const xl = await loadImage(await generateDtfComponentArtwork({ type: "size", color: ink, size: "XL" }));
    const small = await loadImage(await generateDtfComponentArtwork({ type: "size", color: ink, size: "S" }));
    const xxl = await loadImage(await generateDtfComponentArtwork({ type: "size", color: ink, size: "2XL" }));
    for (const img of [xl, small, xxl]) {
      assert.ok(img.height > 20 && img.height < Math.round(1.5 / 2.54 * 300), "size transfer must remain neck-label sized");
      assert.ok(img.width < Math.round(3 / 2.54 * 300), "size transfer must be compact");
    }
    for (const phrase of ["SCAN TO DISCOVER", "WANNA RIDE WITH ME"]) {
      const slogan = await loadImage(await generateDtfComponentArtwork({ type: "text", color: ink, text: phrase }));
      assert.ok(slogan.width < Math.round(28 / 2.54 * 300), "text ink must not exceed the 28cm QR artwork");
      assert.ok(slogan.height > Math.round(4 / 2.54 * 300), "two-line text has full A3-scale line spacing");
      assert.ok(slogan.height < Math.round(9 / 2.54 * 300), "text excludes the QR image");
    }
  }
  assert.equal(typeof cropDtfRegion, "function");
});

test("modular DTF uses one size-specific neck, not a detached size transfer",async()=>{
 const {neededComponents,componentSpec,componentKey}=await import("../src/services/dtf-inventory.service.js");
 const parts=neededComponents({variant:{color:"Black",size:"M"},qrConfig:{textPrint:"SCAN ME"}});
 assert.deepEqual(parts.map(p=>p.type),["logo","neck","text"]);
 assert.equal(parts[1].size,"M");
 assert.notEqual(componentKey(componentSpec("neck","white",{size:"M"})),componentKey(componentSpec("neck","white",{size:"L"})));
});


test("accessory A3 respects the configured 2598px width and contains no shirt logo or neck label",async()=>{
  const qr=createCanvas(100,120);
  const ctx=qr.getContext("2d");
  ctx.fillStyle="#000";ctx.fillRect(0,0,100,120);
  const png=await generatePrintSheet({qrBuffer:qr.toBuffer("image/png"),shirtColor:"Natural",shirtSize:"",productCategory:"accessories",printSize:2598});
  const image=await loadImage(png);
  assert.equal(image.width,3508);assert.equal(image.height,4961);
  const sheet=createCanvas(image.width,image.height);
  const sc=sheet.getContext("2d");sc.drawImage(image,0,0);
  const row=sc.getImageData(0,30,3508,1).data;
  const ink=Array.from({length:3508},(_,x)=>row[x*4+3]>0).filter(Boolean).length;
  assert.equal(ink,2598);
  const below=sc.getImageData(0,3200,3508,1761).data;
  for(let i=3;i<below.length;i+=4)assert.equal(below[i],0,"no neck or logo beneath artwork");
  // A size named L must not make an accessory a T-shirt.
  await generatePrintSheet({qrBuffer:qr.toBuffer("image/png"),shirtColor:"Natural",shirtSize:"L",productCategory:"accessories",printSize:2000});
  await assert.rejects(generatePrintSheet({qrBuffer:qr.toBuffer("image/png"),productCategory:"accessories",printSize:4000}),/fit A3/);
});
test("category overrides legacy shirt sizes, and accessory print size is never silently resized",async()=>{
 const {isTshirtPrintProduct,accessoryPrintWidthPx}=await import("../src/utils/printProductCategory.js");
 assert.equal(isTshirtPrintProduct("Accessories","L"),false);
 assert.equal(isTshirtPrintProduct("T-Shirts","L"),true);
 assert.equal(isTshirtPrintProduct(undefined,"L"),true);
 assert.equal(isTshirtPrintProduct(undefined,""),false);
 assert.equal(accessoryPrintWidthPx({size:2598}),2598);
 assert.throws(()=>accessoryPrintWidthPx({size:0}));
 const {buildPaidOrderDtfRequirements}=await import("../src/services/dtf-inventory.service.js");
 assert.equal(buildPaidOrderDtfRequirements([{id:"bag",productCategory:"accessories",fulfillmentMode:"made_to_order",variant:{size:"L",color:"Black"}}]).needed.length,0);
});


// Inspect the rendered PNG, not just the input flag. A single text row
// has one continuous band of ink for these uppercase slogans.
test("accessory slogans fit on one centered line without changing the QR dimensions", async () => {
  const { generatePrintQrImage } = await import("../src/utils/generatePrintQrImage.js");
  const url = "https://go.skanare.com/TEST-QR";
  const size = 1200;
  const padding = Math.round(size * 0.01);
  const gap = Math.round(size * 0.02);
  const base = await loadImage(await generatePrintQrImage(url, { size, textPrint: "" }));
  for (const phrase of ["SCAN TO DISCOVER", "WANNA RIDE WITH ME", "SCAN TO DISCOVER SOMETHING NEW"]) {
    for (const textPosition of ["top", "bottom"]) {
      const image = await loadImage(await generatePrintQrImage(url, {
        size, textPrint: phrase, textPosition, singleLineText: true,
      }));
      assert.equal(image.width, base.width, "QR width must be unchanged");
      const blockHeight = image.height - base.height - gap;
      assert.ok(blockHeight > 0 && blockHeight <= Math.round(size * 0.1 * 1.15));
      const y = textPosition === "top" ? padding : base.height - padding + gap;
      const canvas = createCanvas(image.width, image.height);
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(0, y, image.width, blockHeight).data;
      let bands = 0, previous = false, left = image.width, right = -1;
      for (let row = 0; row < blockHeight; row++) {
        let hasInk = false;
        for (let x = 0; x < image.width; x++) {
          if (pixels[(row * image.width + x) * 4 + 3] > 0) {
            hasInk = true; left = Math.min(left, x); right = Math.max(right, x);
          }
        }
        if (hasInk && !previous) bands++;
        previous = hasInk;
      }
      assert.equal(bands, 1, "slogan must render as exactly one line of ink");
      assert.ok(right > left && left >= padding && right < image.width - padding);
      assert.ok(Math.abs((left + right) / 2 - image.width / 2) <= size * 0.03);
      const qrY = textPosition === "top" ? blockHeight + gap : 0;
      const reference = createCanvas(base.width, base.height);
      const refCtx = reference.getContext("2d");
      refCtx.drawImage(base, 0, 0);
      // Compare just the QR square, excluding the slogan at either end.
      const side = base.width - 2 * padding;
      assert.deepEqual(ctx.getImageData(padding, qrY + padding, side, side).data,
        refCtx.getImageData(padding, padding, side, side).data);
    }
  }
  const shirt = await loadImage(await generatePrintQrImage(url, { size, textPrint: "SCAN TO DISCOVER" }));
  assert.equal(shirt.height - base.height - gap, 2 * Math.round(size * 0.1 * 1.15));
});

test("real accessory single-line artwork fits the configured 2598px A3 print", async () => {
  const { generatePrintQrImage } = await import("../src/utils/generatePrintQrImage.js");
  const qrBuffer = await generatePrintQrImage("https://go.skanare.com/TEST-QR", {
    size: 2598, textPrint: "SCAN TO DISCOVER", singleLineText: true,
  });
  const image = await loadImage(await generatePrintSheet({
    qrBuffer, productCategory: "accessories", shirtColor: "Natural", shirtSize: "One size", printSize: 2598,
  }));
  assert.equal(image.width, 3508);
  assert.equal(image.height, 4961);
});

function assertSolidNeckPixels(ctx, x, y, width, height, ink) {
  const { data } = ctx.getImageData(x, y, width, height);
  let solid = 0, transparent = 0;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    assert.ok(alpha === 0 || alpha === 255, "neck ink must never be semi-transparent");
    if (alpha === 0) { transparent++; continue; }
    assert.ok(data[i] === ink && data[i + 1] === ink && data[i + 2] === ink,
      "neck ink must be pure monochrome");
    solid++;
  }
  assert.ok(solid > 1000 && transparent > 1000, "both visible artwork and transparent background must remain");
}

test("all standalone neck variants use binary alpha and retain 6cm print width", async () => {
  for (const color of ["black", "white"]) {
    for (const size of ["S", "M", "L", "XL", "2XL"]) {
      const bytes = await generateDtfComponentArtwork({ type: "neck", color, size });
      const image = await loadImage(bytes);
      assert.equal(image.width, Math.round(6 / 2.54 * 300));
      const c = createCanvas(image.width, image.height);
      const ctx = c.getContext("2d");
      ctx.drawImage(image, 0, 0);
      assertSolidNeckPixels(ctx, 0, 0, image.width, image.height, color === "white" ? 255 : 0);
    }
  }
});

test("A3 neck placement does not reintroduce semi-transparent pixels", async () => {
  const qr = createCanvas(64, 64);
  qr.getContext("2d").fillRect(6, 6, 52, 52);
  for (const shirtColor of ["Black", "White"]) {
    for (const shirtSize of ["S", "M", "L", "XL", "2XL"]) {
      const color = shirtColor === "Black" ? "white" : "black";
      const sheet = await loadImage(await generatePrintSheet({
        qrBuffer: qr.toBuffer("image/png"), shirtColor, shirtSize,
      }));
      const neck = await loadImage(await generateDtfComponentArtwork({ type: "neck", color, size: shirtSize }));
      const c = createCanvas(sheet.width, sheet.height);
      const ctx = c.getContext("2d");
      ctx.drawImage(sheet, 0, 0);
      const logoW = 7 / 2.54 * 300, neckW = 6 / 2.54 * 300;
      const x = Math.round((3508 - logoW - 35 - neckW) / 2 + logoW + 35);
      const y = Math.round(40 + (shirtSize === "S" ? 27.5 : 28) / 2.54 * 300);
      assertSolidNeckPixels(ctx, x, y, neck.width, neck.height, color === "white" ? 255 : 0);
    }
  }
});
