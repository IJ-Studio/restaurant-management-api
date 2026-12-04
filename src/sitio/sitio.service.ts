import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { eq, inArray, sql } from 'drizzle-orm';

import { DRIZZLE } from '../database/drizzle/constants';
import type { DrizzleDB } from '../database/drizzle/drizzle.provider';
import {
  platillos,
  restaurante,
  systemSettings,
} from '../database/schema/public.schema';
import { TOPES_TEXTOS } from './sitio.dto';
import type {
  ImagenSitioDto,
  LandingSitioDto,
  SitioDto,
  TextosSitioDto,
} from './sitio.dto';

const CLAVE = 'sitio_imagenes';
type Textos = { [K in keyof TextosSitioDto]-?: string | null };
type Imagenes = Pick<SitioDto, 'portada' | 'colorRespaldo'> & {
  login: ImagenSitioDto | null;
  registro: ImagenSitioDto | null;
  textos: Textos;
  /** Platillos elegidos para la landing; vacío = la web elige sola. */
  landing: { menu: number[]; galeria: number[] };
};
/** Sin configurar: la web usa sus imágenes locales con este color de respaldo. */
const POR_DEFECTO: Imagenes = {
  portada: [],
  login: null,
  registro: null,
  colorRespaldo: '#2B2119',
  textos: Object.fromEntries(
    Object.keys(TOPES_TEXTOS).map((c) => [c, null]),
  ) as Textos,
  landing: { menu: [], galeria: [] },
};
const textoOVacio = (t?: string | null) => t?.trim() || null;

export type Sitio = Imagenes & {
  telefono: string | null;
  whatsapp: string | null;
  direccion: string | null;
};

/** Imágenes y textos de la landing, fotos de login y registro, y teléfono/WhatsApp (P1.5). */
@Injectable()
export class SitioService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async obtener(): Promise<Sitio> {
    const [ajuste] = await this.db
      .select({ value: systemSettings.value })
      .from(systemSettings)
      .where(eq(systemSettings.key, CLAVE))
      .limit(1);
    const [config] = await this.db
      .select({
        telefono: restaurante.telefono,
        whatsapp: restaurante.whatsapp,
        direccion: restaurante.direccion,
      })
      .from(restaurante)
      .limit(1);
    const guardado = (ajuste?.value ?? {}) as Partial<Imagenes>;
    return {
      ...POR_DEFECTO,
      ...guardado,
      // Lo guardado antes de existir los textos no los trae: se completa con vacíos.
      textos: { ...POR_DEFECTO.textos, ...guardado.textos },
      landing: { ...POR_DEFECTO.landing, ...guardado.landing },
      telefono: config?.telefono ?? null,
      whatsapp: config?.whatsapp ?? null,
      direccion: config?.direccion ?? null,
    };
  }

  async guardar(dto: SitioDto): Promise<Sitio> {
    if (dto.landing) await this.validarPlatillos(dto.landing);
    // Sin el bloque (cliente anterior) se conserva la selección guardada.
    const landing = dto.landing
      ? { menu: dto.landing.menu, galeria: dto.landing.galeria }
      : (await this.obtener()).landing;
    const imagenes: Imagenes = {
      portada: dto.portada,
      login: dto.login ?? null,
      registro: dto.registro ?? null,
      colorRespaldo: dto.colorRespaldo,
      textos: Object.fromEntries(
        Object.keys(TOPES_TEXTOS).map((c) => [
          c,
          textoOVacio(dto.textos?.[c as keyof TextosSitioDto]),
        ]),
      ) as Textos,
      landing,
    };
    await this.db.transaction(async (tx) => {
      await tx
        .insert(systemSettings)
        .values({ key: CLAVE, value: imagenes })
        .onConflictDoUpdate({
          target: systemSettings.key,
          set: { value: imagenes, updatedAt: sql`now()` },
        });
      const telefonos = {
        telefono: dto.telefono.trim(),
        whatsapp: dto.whatsapp?.trim() || null,
        // Sin dirección (cliente anterior) se conserva la guardada.
        ...(dto.direccion?.trim() ? { direccion: dto.direccion.trim() } : {}),
      };
      const actualizadas = await tx
        .update(restaurante)
        .set(telefonos)
        .returning({ id: restaurante.id });
      if (actualizadas.length === 0)
        await tx.insert(restaurante).values(telefonos);
    });
    return this.obtener();
  }

  /** Cada platillo elegido existe y está disponible; uno no puede ir en las dos secciones. */
  private async validarPlatillos({ menu, galeria }: LandingSitioDto) {
    if (menu.some((id) => galeria.includes(id)))
      throw new BadRequestException(
        'Un platillo no puede estar en «Platos de la casa» y en la galería a la vez.',
      );
    const ids = [...menu, ...galeria];
    if (ids.length === 0) return;
    const encontrados = await this.db
      .select({ id: platillos.id })
      .from(platillos)
      .where(inArray(platillos.id, ids));
    const hay = new Set(encontrados.map((p) => p.id));
    if (ids.some((id) => !hay.has(id)))
      throw new BadRequestException(
        'Uno de los platillos elegidos ya no existe.',
      );
  }
}
