import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importImageContexts, mergeImageReview, reviewSelections, setAllImageChoices, chooseManualImage, restoreStagedUploads, forgetStagedUpload } from './image-review.ts';

const draft = {
  defaultLocale: 'en', activeLocales: ['en'],
  categories: [{ id: 'c', included: true, useExisting: false, matchedCategoryId: null, names: { en: 'Burgers' },
    products: [{ id: 'p', included: true, names: { en: 'Chicken Burger' }, descriptions: {} }] }],
};
const a = { imageId: 'a', expectedRevision: 1, assetPath: '/media/a.jpg' };
const b = { imageId: 'b', expectedRevision: 1, assetPath: '/media/b.jpg' };
const suggestions = ['c','p'].map(rowId => ({ rowId, contextKey: 'context-' + rowId, candidates: [a,b] }));

test('category and product selections count assignments rather than unique files', () => {
  const contexts = importImageContexts(draft);
  const review = mergeImageReview({}, suggestions, contexts);
  assert.deepEqual(reviewSelections(review, contexts).selections.map(s=>s.rowId), ['c','p']);
  const excluded = structuredClone(draft);
  excluded.categories[0].useExisting = true;
  assert.equal(reviewSelections(review, importImageContexts(excluded)).selections.length, 0);
  const deselected = setAllImageChoices(review, contexts, false);
  assert.equal(reviewSelections(deselected, contexts).selections.length, 0);
  assert.equal(reviewSelections(mergeImageReview(deselected, suggestions, contexts), contexts).selections.length, 0);
});

test('changed or withdrawn selection requires review; refreshing never silently picks a replacement', () => {
  const contexts = importImageContexts(draft);
  const review = mergeImageReview({}, suggestions, contexts);
  const changed = structuredClone(draft);
  changed.categories[0].products[0].names.en = 'Beef Burger';
  const newer = importImageContexts(changed);
  assert.equal(reviewSelections(review,newer).staleCount,1);
  const refreshed = mergeImageReview(review,[{rowId:'p',contextKey:'changed',candidates:[b]}],newer);
  assert.equal(refreshed.p.selectedId,null);
  assert.equal(refreshed.p.needsReview,true);
  assert.equal(reviewSelections(setAllImageChoices(refreshed,newer,false),newer).staleCount,0);
});

test('explicit library selection works with no strict match and survives a refreshed batch', () => {
  const contexts = importImageContexts(draft);
  const choice = {...b, contextKey: 'context-p', manual: true};
  const review = chooseManualImage({}, 'p', contexts.p, choice);
  assert.deepEqual(reviewSelections(review, contexts).selections, [{
    rowId:'p', imageId:'b', expectedRevision:1, contextKey:'context-p', manual:true,
  }]);
  const refreshed = mergeImageReview(review,[{rowId:'p',contextKey:'context-p',candidates:[]}],contexts);
  assert.equal(refreshed.p.selectedId,'b');
  const deselected = setAllImageChoices(refreshed,contexts,false);
  assert.equal(mergeImageReview(deselected,[{rowId:'p',contextKey:'context-p',candidates:[a]}],contexts).p.selectedId,null);
  const changed = mergeImageReview(refreshed,[{rowId:'p',contextKey:'changed',candidates:[a]}],contexts);
  assert.equal(changed.p.needsReview,true);
  assert.equal(changed.p.selectedId,null);
});

test('server-staged upload restores across reload and is never silently replaced', () => {
  const withUpload = {...draft, stagedUploads:[{...a,rowId:'p',expectedRevision:0,contextKey:'ctx',upload:true,manual:true}]};
  const contexts = importImageContexts(withUpload);
  const review = restoreStagedUploads({},withUpload);
  assert.equal(review.p.selectedId,'a');
  assert.equal(reviewSelections(review,contexts).selections[0].upload,true);
  assert.equal(restoreStagedUploads(setAllImageChoices(review,contexts,false),withUpload).p.selectedId,null);
  const replaced = {...withUpload,stagedUploads:[{...withUpload.stagedUploads[0],imageId:'b'}]};
  const stale = restoreStagedUploads(review,replaced);
  assert.equal(stale.p.needsReview,true);
  assert.equal(stale.p.selectedId,null);
  const expired = restoreStagedUploads(review,draft);
  assert.equal(expired.p.needsReview,true);
  const staleUpload = restoreStagedUploads({}, {...withUpload,stagedUploads:[{...withUpload.stagedUploads[0],needsReview:true}]});
  assert.equal(reviewSelections(staleUpload,contexts).staleCount,1);
});

test('removing a staged upload clears only that chosen upload', () => {
  const contexts = importImageContexts(draft);
  const upload = { imageId: 'upload-a', expectedRevision: 0, assetPath: '/media/upload-a.jpg', contextKey: 'context-p', upload: true, manual: true };
  const review = chooseManualImage(mergeImageReview({}, suggestions, contexts), 'p', contexts.p, upload);
  assert.equal(forgetStagedUpload(review, 'p', 'other'), review);
  const removed = forgetStagedUpload(review, 'p', upload.imageId);
  assert.equal(removed.p.selectedId, null);
  assert.equal(removed.p.needsReview, false);
  assert.equal(removed.p.candidates.some(candidate => candidate.imageId === upload.imageId), false);
  assert.equal(removed.c, review.c);
});
