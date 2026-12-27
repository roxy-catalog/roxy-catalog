const assert=require('node:assert/strict');
require('./po-scan.js');
const sample=['T&T SUPERMARKET','PO No.: 123456789','Bill to : S an Francisco Store - 004','GROCERY',
  'Description Ve ndor Item# Size /Pack Order Price Total',
  '123456 GOODS 0010 01A 10oz / 12.00 3.00 1.00 3.00',
  'Total numbe r of ite m count : 1 3.00 3.00'].join('\n');
const x=roxyScan.extract(sample);
assert.equal(x.city,'San Francisco');
assert.equal(x.po,'123456789');
assert.equal(x.body,'001001A,3,CS');
assert.ok(x.verified);
assert.equal(roxyScan.extract(sample,true).po,'');
assert.equal(roxyScan.extract(sample.replace('1 3.00','2 3.00')).verified,false);
assert.equal(roxyScan.extract(sample.replace('0010 01A','0010 ?1A')).verified,false);
assert.equal(roxyScan.extract('Unknown format').tt,false);
assert.equal(roxyScan.layout([{str:'B',transform:[0,0,0,0,30,10]},{str:'A',transform:[0,0,0,0,5,10]}]),'A B');
console.log('PASS PO layout, SKU, missing items, totals, OCR and template checks');
