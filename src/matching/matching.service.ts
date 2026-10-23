import { Inject, Injectable } from '@nestjs/common';
import { tr } from '../common/i18n.js';
import { DB, type Db } from '../db/database.js';
import { clients, properties } from '../db/schema.js';
import { isAvailable, isSeeking, scoreMatch } from './matching.js';
import { eq } from 'drizzle-orm';
import { NotFoundException } from '@nestjs/common';

@Injectable()
export class MatchingService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async clientsForProperty(propertyId: number, limit = 8) {
    const property = await this.db.query.properties.findFirst({
      where: eq(properties.id, propertyId),
    });
    if (!property) throw new NotFoundException(tr('Inmueble no encontrado', 'Property not found'));
    const all = await this.db.select().from(clients);
    return all
      .filter(isSeeking)
      .map((client) => ({ client, ...scoreMatch(client, property) }))
      .filter((m) => m.score >= 40)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  async propertiesForClient(clientId: number, limit = 8) {
    const client = await this.db.query.clients.findFirst({
      where: eq(clients.id, clientId),
    });
    if (!client) throw new NotFoundException(tr('Cliente no encontrado', 'Client not found'));
    const all = await this.db.select().from(properties);
    return all
      .filter(isAvailable)
      .map((property) => ({ property, ...scoreMatch(client, property) }))
      .filter((m) => m.score >= 40)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }
}
