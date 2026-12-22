import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceReadingGuide } from '../dist/evidence.js';
import { adaptResearchEvidence } from '../dist/researchEvidence.js';
import { presentResearch } from '../dist/researchPresentation.js';
import { searchFamily } from '../dist/researchSearchScope.js';
import { maintenanceFor } from '../dist/taxMaintenance.js';
import { coverageActor, coverageFixture, coverageReview, providerResponse } from './fixtures/authority-provider.mjs';

const oldNumber = '서면-2021-법령해석법인-1922';
const oldId = '010000000000514814';
const replacement = { documentNumber: '기획재정부 조세정책과-1837', ntstDcmId: '010000000000575089' };
const record = { maintenanceId: '200000000000000149', registeredDate: '2026-11-10', maintainedCases: [replacement] };
const reading = '보관된 합성 회신 원문';
const result = payload => ({ server: { name: 'korean-taxlaw', version: '2.1.5' },
  result: { content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload,
    _meta: { 'legal-harness/taxlaw': { repository: 'zisu17/korean-taxlaw-mcp' } } } });
const detail = (maintenance, overrides = {}) => result({ document: { domain: 'interpretation', documentType: '질의회신',
  ntstDcmId: oldId, documentNumber: oldNumber, productionDate: '2021-06-16', postedDate: '2021-07-07',
  answer: reading, ...(maintenance ? { maintenance } : {}), ...overrides } });
const lookup = (f, s) => f.api('research_legal_sources', s, { issue_ids: ['case'], purpose: 'support',
  tool: 'get_tax_document', arguments: { ntst_dcm_id: oldId } });
const reuse = (f, s, evidence) => f.api('reuse_legal_evidence', s, { issue_ids: ['case'], evidence_ids: [evidence.evidence_id] });
const read = (f, s, args = {}) => f.service.run('get_legal_research', coverageActor, { research_id: s.research_id, ...args });
const maintenanceList = items => result({ documentType: '세법해석정비', dateBasis: 'maintenanceRegistered', items });
const listLookup = (f, s) => f.api('research_legal_sources', s, { issue_ids: ['case'], purpose: 'context',
  tool: 'search_tax_interpretations', arguments: { type: 'maintenance', query: oldNumber } });

test('NTS detail keeps maintenance states and registration date independent of document production', () => {
  for (const status of ['deleted', 'deletion_scheduled', 'maintained', 'not_listed', 'unknown']) {
    const response = detail({ status, ...(status === 'deleted' ? { records: [record] } : {}) });
    const receipt = adaptResearchEvidence('get_tax_document', { ntst_dcm_id: oldId }, response);
    assert.equal(receipt.body_scope, 'body_returned');
    assert.equal(receipt.document_version, '2021-06-16');
    assert.equal(receipt.identity.date, '2021-06-16');
    assert.equal(receipt.maintenance.status, status);
    assert.equal(sourceReadingGuide('get_tax_document', response.result).maintenance_status, status);
    if (status === 'deleted') assert.deepEqual(receipt.maintenance.records, [{ maintenance_id: record.maintenanceId,
      registered_date: '2026-11-10', maintained_cases: [{ document_number: replacement.documentNumber, document_id: replacement.ntstDcmId }] }]);
  }
  assert.equal(adaptResearchEvidence('get_tax_document', {}, detail({ status: 'not_listed', listStale: true })).maintenance.status, 'unknown');
  assert.equal(adaptResearchEvidence('get_tax_document', {}, detail()).maintenance.status, 'unknown');
  const legacy = detail();
  delete legacy.result._meta;
  assert.equal(adaptResearchEvidence('get_tax_document', {}, legacy).maintenance, undefined);
  assert.equal(adaptResearchEvidence('get_tax_document', {}, detail(undefined, { domain: 'decision', documentType: '심판결정' })).maintenance, undefined);
  assert.equal(adaptResearchEvidence('lookup_local_tax_document', {}, detail({ status: 'deleted' }, { taxLevel: 'local' })).maintenance, undefined);
});

test('maintenance list preserves the 2905 and 5103 rows without changing the exact-lookup branch', () => {
  // The handoff confirms the numbers and the kept provision. Synthetic IDs exercise exact-ID association offline.
  const numbers = ['서면-2022-법규재산-2905', '서면-2022-부동산-5103'];
  const cases = numbers.map((documentNumber, index) => ({ documentNumber, ntstDcmId: String(index + 1).padStart(18, '0') }));
  const args = { type: 'maintenance', query: numbers[0] };
  const listing = result({ documentType: '세법해석정비', dateBasis: 'maintenanceRegistered', items: [{
    state: 'completed', maintenanceId: '200000000000000139', deletedCases: cases,
    maintainedCases: [{ documentNumber: '소득세법 시행령 제155조의3' }],
  }] });
  const receipt = adaptResearchEvidence('search_tax_interpretations', args, listing);
  assert.equal(searchFamily('search_tax_interpretations', args), 'unknown');
  assert.equal(receipt.body_scope, 'discovery_only');
  for (const item of cases) {
    const document = adaptResearchEvidence('search_tax_interpretations', { ...args, document_number: item.documentNumber },
      detail({ status: 'not_listed' }, item));
    assert.equal(document.body_scope, 'body_returned');
    const status = maintenanceFor(document, [receipt]);
    assert.equal(status.status, 'deleted');
    assert.equal(status.records[0].maintained_cases[0].document_number, '소득세법 시행령 제155조의3');
  }
  const homonym = adaptResearchEvidence('get_tax_document', {}, detail({ status: 'not_listed' }, { documentNumber: numbers[0], ntstDcmId: oldId }));
  assert.equal(maintenanceFor(homonym, [receipt]).status, 'not_listed');
});

test('maintenance discovery preserves all returned rows and case IDs and reports provider omissions', () => {
  const deletedCases = Array.from({ length: 11 }, (_, i) => ({
    ntstDcmId: String(i + 1).padStart(18, '0'), documentNumber: `fixture-${i + 1}`,
  }));
  const listing = maintenanceList(Array.from({ length: 21 }, (_, i) => ({
    state: 'completed', maintenanceId: String(i + 100).padStart(18, '0'),
    deletedCases: i === 20 ? deletedCases : [{ ntstDcmId: String(i + 100).padStart(18, '0') }],
    ...(i === 20 ? { moreDeletedCases: 2, moreMaintainedCases: 3 } : {}),
  })));
  const receipt = adaptResearchEvidence('search_tax_interpretations', { type: 'maintenance' }, listing);
  assert.equal(receipt.maintenance_records.length, 21);
  assert.equal(receipt.maintenance_records[20].deleted_ids.length, 11);
  const document = adaptResearchEvidence('get_tax_document', {}, detail({ status: 'not_listed' }, deletedCases[10]));
  const status = maintenanceFor(document, [receipt]);
  assert.equal(status.status, 'deleted');
  assert.equal(status.records[0].more_deleted_cases, 2);
  assert.equal(status.records[0].more_maintained_cases, 3);
  const unlisted = adaptResearchEvidence('get_tax_document', {}, detail({ status: 'not_listed' }));
  assert.equal(maintenanceFor(unlisted, [receipt]).status, 'not_listed');
});

test('a scheduled deletion survives a later not-listed detail and yields to a completed deletion', async t => {
  let listState = 'scheduled';
  const f = coverageFixture((name, args) => {
    if (name === 'get_tax_document') return detail({ status: 'not_listed' });
    if (name === 'search_tax_interpretations') return maintenanceList([{ ...record, state: listState,
      deletedCases: [{ documentNumber: oldNumber, ntstDcmId: oldId }],
    }]);
    return providerResponse(name, args);
  });
  t.after(() => f.service.close());
  let state = await lookup(f, await listLookup(f, await f.start()));
  const body = state.evidence.find(e => e.tool === 'get_tax_document');
  assert.equal(body.maintenance.status, 'deletion_scheduled');
  state = await f.api('update_legal_research', state, { plan: state.plan });
  await assert.rejects(reuse(f, state, body), { code: 'NTS_INTERPRETATION_DELETION_SCHEDULED' });
  listState = 'completed';
  state = await listLookup(f, state);
  assert.equal(state.evidence.find(e => e.evidence_id === body.evidence_id).maintenance.status, 'deleted');
});

for (const [status, code] of [['deleted', 'NTS_INTERPRETATION_DELETED'],
  ['deletion_scheduled', 'NTS_INTERPRETATION_DELETION_SCHEDULED'], ['unknown', 'NTS_INTERPRETATION_MAINTENANCE_UNCONFIRMED']]) {
  test(`current citation and archived reuse respect ${status}`, async t => {
    const f = coverageFixture((name, args) => name === 'get_tax_document' ? detail({ status }) : providerResponse(name, args));
    t.after(() => f.service.close());
    const state = await lookup(f, await f.law(await f.start()));
    const body = state.evidence.find(e => e.tool === 'get_tax_document');
    assert.equal(body.passages[0].text, reading);
    const input = coverageReview(state);
    const citation = { evidence_id: body.evidence_id, passage_id: body.passages[0].passage_id,
      quote: reading, relation: 'direct', reason: '합성 회신의 직접 인용' };
    input.analysis[0].claims[0].citations.push(citation);
    let review = await f.service.run('review_legal_reasoning', coverageActor, input);
    assert.ok(review.findings.some(finding => finding.code === code && finding.severity === (status === 'deleted' ? 'blocked' : 'needs_info')));
    const reviewed = await read(f, state);
    const historical = coverageReview(reviewed);
    historical.analysis[0].claims[0].citations.push({ ...citation, relation: 'background' });
    review = await f.service.run('review_legal_reasoning', coverageActor, historical);
    assert.ok(!review.findings.some(finding => finding.code === code));
    const revised = await f.api('update_legal_research', await read(f, state), { plan: state.plan });
    await assert.rejects(reuse(f, revised, body), { code });
  });
}

test('observed deletion prevents reconnecting an older not-listed snapshot on a later revision', async t => {
  const f = coverageFixture((name, args) => {
    if (name === 'get_tax_document') return detail({ status: 'not_listed' });
    if (name === 'search_tax_interpretations') return result({ documentType: '세법해석정비', dateBasis: 'maintenanceRegistered', items: [{
      ...record, state: 'completed', deletedCases: [{ documentNumber: oldNumber, ntstDcmId: oldId }],
    }] });
    return providerResponse(name, args);
  });
  t.after(() => f.service.close());
  let state = await lookup(f, await f.start());
  const body = state.evidence[0];
  state = await f.api('update_legal_research', state, { plan: state.plan });
  const guide = (session, view = 'summary') => presentResearch('get_legal_research', { view }, {
    ...session, interview: { next_action: 'assess_requirements' },
    requirements: [{ issue_id: 'case', scope_status: 'current', status: 'unresolved' }],
  }).next_step_guide.requirement_sources.issues[0];
  assert.deepEqual(guide(state), { issue_id: 'case', action: 'reuse', manifest_id: body.manifest_id });
  state = await reuse(f, state, body);
  assert.equal(state.evidence[0].revision, state.revision);
  assert.deepEqual(guide(state), { issue_id: 'case', action: 'assess', evidence_id: body.evidence_id });
  state = await listLookup(f, state);
  assert.equal(state.ledger.candidates.length, 0);
  const select = { evidence_ids: [body.evidence_id] };
  const selected = presentResearch('get_legal_research', select, await read(f, state, select));
  assert.equal(selected.evidence_index[0].maintenance.status, 'deleted');
  assert.equal(selected.evidence[0].maintenance.status, 'deleted');
  assert.equal(selected.evidence[0].passages[0].text, reading);
  assert.equal(selected.evidence[0].response_hash, body.response_hash);
  assert.equal(body.maintenance.status, 'not_listed');
  for (const [view, collection] of [['summary', 'evidence_index'], ['evidence_index', 'items'], ['full', 'evidence']]) {
    const output = presentResearch('get_legal_research', { view }, await read(f, state, { view }));
    assert.equal(output[collection].find(e => e.evidence_id === body.evidence_id).maintenance.status, 'deleted');
  }
  assert.deepEqual(guide(state, 'requirements'), { issue_id: 'case', action: 'retrieve' });
  state = await f.api('update_legal_research', state, { plan: state.plan });
  assert.deepEqual(guide(state), { issue_id: 'case', action: 'retrieve' });
  await assert.rejects(reuse(f, state, body), { code: 'NTS_INTERPRETATION_DELETED' });
});
