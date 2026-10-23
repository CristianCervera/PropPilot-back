import { VisitPatchSchema } from '../visits/visits.service.js';
import { ClientFiltersSchema, ClientInputSchema, ClientPatchSchema } from './clients.service.js';

describe('client schemas', () => {
  it('defaults a new client to a fresh buyer lead', () => {
    expect(ClientInputSchema.parse({ name: 'Marta' })).toMatchObject({
      type: 'comprador',
      status: 'nuevo',
      preferences: {},
    });
  });

  it('moving a client in the pipeline only touches its status', () => {
    expect(ClientPatchSchema.parse({ status: 'negociando' })).toEqual({ status: 'negociando' });
  });

  it('parses comma-separated status filters', () => {
    expect(ClientFiltersSchema.parse({ statuses: 'nuevo,visitando' }).statuses).toEqual(['nuevo', 'visitando']);
  });

  it('rejects invalid emails', () => {
    expect(ClientInputSchema.safeParse({ name: 'Marta', email: 'no-es-email' }).success).toBe(false);
  });
});

describe('visit schemas', () => {
  it('closing a visit does not reset its duration or schedule', () => {
    expect(VisitPatchSchema.parse({ status: 'realizada', feedback: 'Bien' })).toEqual({
      status: 'realizada',
      feedback: 'Bien',
    });
  });
});
