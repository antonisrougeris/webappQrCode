import test from "node:test";
import assert from "node:assert/strict";
import { GIFT_REWARD_THRESHOLD, GIFT_REWARD_SLUG, qualifiesForGift, merchandiseSubtotal, freeGiftItem, availableGiftVariant, giftOrderItem, readGiftProduct } from "../src/services/free-gift-reward.service.js";

const tote = {id:"actual-tote-doc",slug:GIFT_REWARD_SLUG,title:"Scan to Discover Tote Bag",translations:{el:{title:"Τσάντα Scan to Discover"}},price:9.9,discountType:"amount",discountAmount:3,stock:5,images:["/tote.png"],customQr:true,qrConfig:{textPrint:"SCAN TO DISCOVER",size:2030}};

test("one gift at 80 EUR of paid merchandise, never on the gift itself", () => {
  assert.equal(GIFT_REWARD_THRESHOLD,80);
  assert.equal(qualifiesForGift(79.99),false);
  assert.equal(qualifiesForGift(80),true);
  assert.equal(qualifiesForGift(95),true);
  assert.equal(merchandiseSubtotal([{price:70,quantity:1},{price:20,quantity:1,isFreeReward:true}]),70);
  assert.equal(merchandiseSubtotal([{price:40,quantity:2}]),80);
});
test("gift and order use real tote ID, current price, image, locale and QR configuration", () => {
  const item = freeGiftItem(tote);
  assert.equal(item.productId,tote.id);
  assert.equal(item.slug,"scan-to-discover-tote-bag");
  assert.equal(item.image,"/tote.png");
  assert.equal(item.price,0);
  assert.equal(item.originalPrice,6.9);
  assert.equal(item.quantity,1);
  assert.equal(item.isFreeReward,true);
  assert.equal(item.qrDestination,"https://skanare.com/");
  assert.equal(item.qrConfig.textPrint,"SCAN TO DISCOVER");
  assert.equal(item.qrConfig.size,2030);
  const order = giftOrderItem(tote,null,"el","orderitem");
  assert.equal(order.productId,tote.id);
  assert.equal(order.title,"Τσάντα Scan to Discover");
  assert.equal(order.unitPrice,0);
  assert.equal(order.lineTotal,0);
  assert.equal(order.originalUnitPrice,6.9);
  assert.equal(order.customQr,true);
});
test("inactive, missing, sold-out and fully consumed paid stock do not earn a gift", () => {
  assert.equal(availableGiftVariant(null),null);
  assert.equal(availableGiftVariant({...tote,active:false}),null);
  assert.equal(availableGiftVariant({...tote,stock:0}),null);
  assert.equal(availableGiftVariant(tote,[{productId:tote.id,quantity:5}]),null);
  assert.equal(availableGiftVariant({...tote,variants:[{sku:"NATURAL",stock:0}]}),null);
  const variant = {sku:"NATURAL",color:"Natural",stock:2};
  assert.equal(availableGiftVariant({...tote,variants:[variant]}),variant);
  assert.equal(availableGiftVariant({...tote,variants:[variant]},[{productId:tote.id,variant,quantity:2}]),null);
});
test("look up the exact canonical slug in cart and checkout transaction, not a hardcoded ID",async()=>{
  let found=[{id:tote.id,data:()=>({...tote,id:"stale-id"})}];
  const query = {where(field,op,value){assert.deepEqual([field,op,value],["slug","==",GIFT_REWARD_SLUG]);return this;},limit(n){assert.equal(n,2);return this;},async get(){return {docs:found};}};
  const db = {collection(){return query;}};
  assert.equal((await readGiftProduct(db)).id,tote.id);
  assert.equal((await readGiftProduct(db,{get:q=>q.get()})).id,tote.id);
  found=[{id:tote.id,data:()=>({...tote,active:false})}];
  assert.equal(await readGiftProduct(db),null);
  found=[];
  assert.equal(await readGiftProduct(db),null);
});
