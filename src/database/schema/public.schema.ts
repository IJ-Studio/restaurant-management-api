import {
  pgTable,
  unique,
  uniqueIndex,
  type AnyPgColumn,
  serial,
  varchar,
  text,
  smallint,
  boolean,
  time,
  char,
  integer,
  bigint,
  timestamp,
  numeric,
  foreignKey,
  json,
  jsonb,
  index,
  uuid,
  check,
  date,
  bigserial,
  inet,
  primaryKey,
  pgView,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const direccionesCliente = pgTable(
  'direcciones_cliente',
  {
    id: serial().primaryKey().notNull(),
    clienteId: uuid('cliente_id').notNull(),
    alias: varchar({ length: 60 }).default('Casa'),
    linea1: varchar({ length: 200 }).notNull(),
    linea2: varchar({ length: 200 }),
    colonia: varchar({ length: 100 }),
    referencias: text(),
    esPrincipal: boolean('es_principal').default(false),
    codigoPostal: varchar('codigo_postal', { length: 5 }), // 👈 NUEVO
    ciudad: varchar({ length: 100 }), // 👈 NUEVO
    estado: varchar({ length: 100 }), // 👈 NUEVO
  },
  (table) => [
    index('idx_direcciones_cliente_cliente_id').using(
      'btree',
      table.clienteId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.clienteId],
      foreignColumns: [clientes.id],
      name: 'direcciones_cliente_cliente_id_fkey',
    }).onDelete('cascade'),
  ],
);
export const categoriasMenu = pgTable(
  'categorias_menu',
  {
    id: serial().primaryKey().notNull(),
    nombre: varchar({ length: 100 }).notNull(),
    descripcion: text(),
    imagenUrl: text('imagen_url'),
    orden: smallint().default(0),
    activa: boolean().default(true),
    disponibleDesde: time('disponible_desde'),
    disponibleHasta: time('disponible_hasta'),
    icono: varchar({ length: 50 }),
    color: char({ length: 7 }),
    // comida o bebida (2026-11-05-categorias-tipo.sql); NULL en las categorías aún sin clasificar.
    tipo: varchar({ length: 10 }),
  },
  (table) => [unique('categorias_menu_nombre_key').on(table.nombre)],
);

export const users = pgTable(
  'users',
  {
    id: serial().primaryKey().notNull(),
    name: varchar({ length: 50 }).notNull(),
    lastname: varchar({ length: 50 }).notNull(),
    email: varchar({ length: 100 }).notNull(),
    phone: varchar({ length: 20 }).notNull(),
    password: text().notNull(),
    verified: boolean().default(false).notNull(),
    loginAttempts: integer('login_attempts').default(0).notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    loginLockUntil: bigint('login_lock_until', { mode: 'number' })
      .default(0)
      .notNull(),
    recoveryAttempts: integer('recovery_attempts').default(0).notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    recoveryLockUntil: bigint('recovery_lock_until', { mode: 'number' })
      .default(0)
      .notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    sessionTime: bigint('session_time', { mode: 'number' })
      .default(0)
      .notNull(),
    roleId: integer('role_id'),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique('users_email_unique').on(table.email),
    // Único sin distinguir mayúsculas (migración 2026-11-05-email-unico-minusculas.sql).
    uniqueIndex('users_email_lower_key').using(
      'btree',
      sql`lower(${table.email})`,
    ),
  ],
);

export const inventarioProductos = pgTable('inventario_productos', {
  id: serial().primaryKey().notNull(),
  name: text().notNull(),
  sku: varchar({ length: 50 }).default('').notNull(),
  category: varchar({ length: 50 }).notNull(),
  unit: varchar({ length: 20 }).default('pza').notNull(),
  stock: numeric({ precision: 10, scale: 3 }).default('0').notNull(),
  minStock: numeric('min_stock', { precision: 10, scale: 3 })
    .default('0')
    .notNull(),
  maxStock: numeric('max_stock', { precision: 10, scale: 3 })
    .default('100')
    .notNull(),
  costPerUnit: numeric('cost_per_unit', { precision: 10, scale: 2 })
    .default('0')
    .notNull(),
  supplier: text().default('').notNull(),
  active: boolean().default(true).notNull(),
  lastUpdated: timestamp('last_updated', { mode: 'string' }).defaultNow(),
  createdAt: timestamp('created_at', { mode: 'string' }).defaultNow(),
});

export const inventarioMermas = pgTable(
  'inventario_mermas',
  {
    id: serial().primaryKey().notNull(),
    productId: integer('product_id'),
    productName: text('product_name').notNull(),
    quantity: numeric({ precision: 10, scale: 3 }).notNull(),
    unit: varchar({ length: 20 }).notNull(),
    reason: varchar({ length: 50 }).notNull(),
    justification: text().notNull(),
    reportedBy: text('reported_by').default('').notNull(),
    // Id de quien la registró (2026-11-05-mermas-autor.sql); nulo en las antiguas.
    reportadoPorId: integer('reportado_por_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    cost: numeric({ precision: 10, scale: 2 }).default('0').notNull(),
    date: timestamp({ mode: 'string' }).defaultNow(),
    createdAt: timestamp('created_at', { mode: 'string' }).defaultNow(),
  },
  (table) => [
    index('idx_inventario_mermas_reportado_por_id').using(
      'btree',
      table.reportadoPorId.asc().nullsLast(),
    ),
    index('idx_inventario_mermas_product_id').using(
      'btree',
      table.productId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.productId],
      foreignColumns: [inventarioProductos.id],
      name: 'inventario_mermas_product_id_inventario_productos_id_fk',
    }),
  ],
);

export const inventarioOrdenes = pgTable(
  'inventario_ordenes',
  {
    id: serial().primaryKey().notNull(),
    folio: varchar({ length: 30 }).notNull(),
    supplierId: integer('supplier_id'),
    supplierName: text('supplier_name').notNull(),
    status: varchar({ length: 30 }).default('borrador').notNull(),
    items: json().default([]).notNull(),
    total: numeric({ precision: 10, scale: 2 }).default('0').notNull(),
    expectedAt: text('expected_at'),
    receivedAt: text('received_at'),
    notes: text(),
    createdAt: timestamp('created_at', { mode: 'string' }).defaultNow(),
  },
  (table) => [
    index('idx_inventario_ordenes_supplier_id').using(
      'btree',
      table.supplierId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.supplierId],
      foreignColumns: [inventarioProveedores.id],
      name: 'inventario_ordenes_supplier_id_inventario_proveedores_id_fk',
    }),
  ],
);

export const inventarioProveedores = pgTable('inventario_proveedores', {
  id: serial().primaryKey().notNull(),
  name: text().notNull(),
  contact: text().default(''),
  email: text().default(''),
  phone: text().default(''),
  website: text(),
  address: text(),
  category: text().default('').notNull(),
  products: json().default([]).notNull(),
  paymentTerms: text('payment_terms').default('Contado').notNull(),
  deliveryDays: integer('delivery_days').default(1).notNull(),
  active: boolean().default(true).notNull(),
  notes: text(),
  createdAt: timestamp('created_at', { mode: 'string' }).defaultNow(),
});

export const inventarioProveedorProducto = pgTable(
  'inventario_proveedor_producto',
  {
    id: serial().primaryKey().notNull(),
    proveedorId: integer('proveedor_id').notNull(),
    productoId: integer('producto_id').notNull(),
    esPrincipal: boolean('es_principal').default(true),
    notas: text(),
    createdAt: timestamp('created_at', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
  },
  (table) => [
    index('idx_inventario_proveedor_producto_producto_id').using(
      'btree',
      table.productoId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.productoId],
      foreignColumns: [inventarioProductos.id],
      name: 'inventario_proveedor_producto_producto_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.proveedorId],
      foreignColumns: [inventarioProveedores.id],
      name: 'inventario_proveedor_producto_proveedor_id_fkey',
    }).onDelete('cascade'),
    unique('inventario_proveedor_producto_proveedor_id_producto_id_key').on(
      table.proveedorId,
      table.productoId,
    ),
  ],
);

export const systemSettings = pgTable(
  'system_settings',
  {
    id: serial().primaryKey().notNull(),
    key: varchar({ length: 100 }).notNull(),
    value: jsonb().notNull(),
    updatedAt: timestamp('updated_at', { mode: 'string' }).defaultNow(),
  },
  (table) => [unique('system_settings_key_key').on(table.key)],
);

export const menusDelDiaItems = pgTable(
  'menus_del_dia_items',
  {
    id: serial().primaryKey().notNull(),
    menuDiaId: integer('menu_dia_id').notNull(),
    platilloId: integer('platillo_id').notNull(),
    tipo: varchar({ length: 30 }),
    orden: smallint().default(0),
  },
  (table) => [
    index('idx_menus_del_dia_items_menu_dia_id').using(
      'btree',
      table.menuDiaId.asc().nullsLast(),
    ),
    index('idx_menus_del_dia_items_platillo_id').using(
      'btree',
      table.platilloId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.menuDiaId],
      foreignColumns: [menusDelDia.id],
      name: 'menus_del_dia_items_menu_dia_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.platilloId],
      foreignColumns: [platillos.id],
      name: 'menus_del_dia_items_platillo_id_fkey',
    }),
  ],
);

export const recetas = pgTable(
  'recetas',
  {
    id: serial().primaryKey().notNull(),
    platilloId: integer('platillo_id').notNull(),
    varianteId: integer('variante_id'),
    version: smallint().default(1),
    activa: boolean().default(true),
    costoCalculado: numeric('costo_calculado', { precision: 10, scale: 4 }),
    margenPct: numeric('margen_pct', { precision: 5, scale: 2 }),
    procedimiento: text(),
    fotoEmplatado: text('foto_emplatado'),
    tiempoPrepMin: integer('tiempo_prep_min'),
    porcionGramos: numeric('porcion_gramos', { precision: 7, scale: 2 }),
    creadoEn: timestamp('creado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
    actualizadoEn: timestamp('actualizado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
  },
  (table) => [
    index('idx_recetas_platillo_id').using(
      'btree',
      table.platilloId.asc().nullsLast(),
    ),
    index('idx_recetas_variante_id').using(
      'btree',
      table.varianteId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.platilloId],
      foreignColumns: [platillos.id],
      name: 'recetas_platillo_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.varianteId],
      foreignColumns: [variantesPlatillo.id],
      name: 'recetas_variante_id_fkey',
    }),
  ],
);

export const ordenItems = pgTable(
  'orden_items',
  {
    id: serial().primaryKey().notNull(),
    ordenId: uuid('orden_id').notNull(),
    platilloId: integer('platillo_id').notNull(),
    varianteId: integer('variante_id'),
    comboId: integer('combo_id'),
    cantidad: smallint().default(1).notNull(),
    precioUnitario: numeric('precio_unitario', {
      precision: 10,
      scale: 2,
    }).notNull(),
    descuento: numeric({ precision: 10, scale: 2 }).default('0'),
    subtotal: numeric({ precision: 10, scale: 2 }),
    estatus: varchar({ length: 30 }).default('pendiente'),
    estacionId: integer('estacion_id'),
    notas: text(),
    enviadoCocina: boolean('enviado_cocina').default(false),
    tiempoEnvio: timestamp('tiempo_envio', {
      withTimezone: true,
      mode: 'string',
    }),
    tiempoListo: timestamp('tiempo_listo', {
      withTimezone: true,
      mode: 'string',
    }),
    tiempoEntrega: timestamp('tiempo_entrega', {
      withTimezone: true,
      mode: 'string',
    }),
    creadoEn: timestamp('creado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
  },
  (table) => [
    index('idx_orden_items_combo_id').using(
      'btree',
      table.comboId.asc().nullsLast(),
    ),
    index('idx_orden_items_estacion_id').using(
      'btree',
      table.estacionId.asc().nullsLast(),
    ),
    index('idx_orden_items_variante_id').using(
      'btree',
      table.varianteId.asc().nullsLast(),
    ),
    index('idx_orden_items_orden').using(
      'btree',
      table.ordenId.asc().nullsLast().op('uuid_ops'),
    ),
    index('idx_orden_items_platillo').using(
      'btree',
      table.platilloId.asc().nullsLast().op('int4_ops'),
    ),
    foreignKey({
      columns: [table.comboId],
      foreignColumns: [combos.id],
      name: 'orden_items_combo_id_fkey',
    }),
    foreignKey({
      columns: [table.estacionId],
      foreignColumns: [estacionesCocina.id],
      name: 'orden_items_estacion_id_fkey',
    }),
    foreignKey({
      columns: [table.ordenId],
      foreignColumns: [ordenes.id],
      name: 'orden_items_orden_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.platilloId],
      foreignColumns: [platillos.id],
      name: 'orden_items_platillo_id_fkey',
    }),
    foreignKey({
      columns: [table.varianteId],
      foreignColumns: [variantesPlatillo.id],
      name: 'orden_items_variante_id_fkey',
    }),
  ],
);

export const recetasIngredientes = pgTable(
  'recetas_ingredientes',
  {
    id: serial().primaryKey().notNull(),
    recetaId: integer('receta_id').notNull(),
    ingredienteId: integer('ingrediente_id').notNull(),
    cantidad: numeric({ precision: 10, scale: 4 }).notNull(),
    unidadId: integer('unidad_id').notNull(),
    esOpcional: boolean('es_opcional').default(false),
    notas: varchar({ length: 255 }),
  },
  (table) => [
    index('idx_recetas_ingredientes_ingrediente_id').using(
      'btree',
      table.ingredienteId.asc().nullsLast(),
    ),
    index('idx_recetas_ingredientes_unidad_id').using(
      'btree',
      table.unidadId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.ingredienteId],
      foreignColumns: [ingredientes.id],
      name: 'recetas_ingredientes_ingrediente_id_fkey',
    }),
    foreignKey({
      columns: [table.recetaId],
      foreignColumns: [recetas.id],
      name: 'recetas_ingredientes_receta_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.unidadId],
      foreignColumns: [unidadesMedida.id],
      name: 'recetas_ingredientes_unidad_id_fkey',
    }),
    unique('recetas_ingredientes_receta_id_ingrediente_id_key').on(
      table.recetaId,
      table.ingredienteId,
    ),
  ],
);

export const ventas = pgTable(
  'ventas',
  {
    id: serial().primaryKey().notNull(),
    platilloId: integer('platillo_id').notNull(),
    cantidad: integer().notNull(),
    precioUnitario: numeric('precio_unitario', {
      precision: 10,
      scale: 2,
    }).notNull(),
    total: numeric({ precision: 12, scale: 2 }).notNull(),
    fecha: timestamp({ withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_ventas_platillo_id').using(
      'btree',
      table.platilloId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.platilloId],
      foreignColumns: [platillos.id],
      name: 'ventas_platillo_id_fkey',
    }),
  ],
);

export const restaurante = pgTable('restaurante', {
  id: serial().primaryKey().notNull(),
  nombre: varchar({ length: 150 }).default('El Quijote').notNull(),
  nombreLegal: varchar('nombre_legal', { length: 200 }),
  rfc: varchar({ length: 20 }),
  logoUrl: text('logo_url'),
  slogan: varchar({ length: 255 }),
  descripcion: text(),
  direccion: varchar({ length: 200 })
    .default('Calle Morelos #32, Esq. Hidalgo')
    .notNull(),
  colonia: varchar({ length: 100 }).default('Zona Centro'),
  ciudad: varchar({ length: 100 }).default('Huejutla de Reyes'),
  estado: varchar({ length: 100 }).default('Hidalgo'),
  codigoPostal: varchar('codigo_postal', { length: 10 }).default('43000'),
  latitud: numeric({ precision: 10, scale: 7 }).default('21.1378'),
  longitud: numeric({ precision: 10, scale: 7 }).default('-98.4186'),
  telefono: varchar({ length: 20 }).default('+52 771 702 8172'),
  whatsapp: varchar({ length: 20 }),
  email: varchar({ length: 150 }),
  facebookUrl: text('facebook_url').default(
    'https://www.facebook.com/ElQuijote.Huejutla',
  ),
  instagramUrl: text('instagram_url'),
  moneda: char({ length: 3 }).default('MXN'),
  zonaHoraria: varchar('zona_horaria', { length: 60 }).default(
    'America/Mexico_City',
  ),
  impuestoPct: numeric('impuesto_pct', { precision: 5, scale: 2 }).default(
    '16.00',
  ),
  propinaSugeridaPct: numeric('propina_sugerida_pct', {
    precision: 5,
    scale: 2,
  }).default('10.00'),
  formatoFolio: varchar('formato_folio', { length: 30 }).default('QJT-NNNNNN'),
  mensajeTicket: text('mensaje_ticket').default(
    '¡Gracias por su visita a El Quijote!',
  ),
  pieTicket: text('pie_ticket').default(
    'Calle Morelos #32 Esq. Hidalgo, Huejutla de Reyes, Hgo.',
  ),
  tiempoEsperaMin: integer('tiempo_espera_min').default(15),
  aceptaReservas: boolean('acepta_reservas').default(true),
  aceptaTakeout: boolean('acepta_takeout').default(true),
  permitePropinaTarjeta: boolean('permite_propina_tarjeta').default(true),
  politicaCancelacion: text('politica_cancelacion'),
  anioFundacion: integer('anio_fundacion'),
  activo: boolean().default(true),
  creadoEn: timestamp('creado_en', {
    withTimezone: true,
    mode: 'string',
  }).defaultNow(),
  actualizadoEn: timestamp('actualizado_en', {
    withTimezone: true,
    mode: 'string',
  }).defaultNow(),
  duracionReservaDefault: integer('duracion_reserva_default').default(90),
  diasConfirmacion: integer('dias_confirmacion').default(3),
});

export const horarios = pgTable(
  'horarios',
  {
    id: serial().primaryKey().notNull(),
    diaSemana: smallint('dia_semana').notNull(),
    apertura: time(),
    cierre: time(),
    horaCocinaCierre: time('hora_cocina_cierre'),
    cerrado: boolean().default(false),
    notas: varchar({ length: 150 }),
  },
  (table) => [
    unique('horarios_dia_semana_key').on(table.diaSemana),
    check(
      'horarios_dia_semana_check',
      sql`(dia_semana >= 0) AND (dia_semana <= 6)`,
    ),
  ],
);

export const horariosEspeciales = pgTable(
  'horarios_especiales',
  {
    id: serial().primaryKey().notNull(),
    fecha: date().notNull(),
    apertura: time(),
    cierre: time(),
    cerrado: boolean().default(false),
    motivo: varchar({ length: 150 }),
  },
  (table) => [unique('horarios_especiales_fecha_key').on(table.fecha)],
);

export const alergenos = pgTable(
  'alergenos',
  {
    id: serial().primaryKey().notNull(),
    nombre: varchar({ length: 80 }).notNull(),
  },
  (table) => [unique('alergenos_nombre_key').on(table.nombre)],
);

export const platillos = pgTable(
  'platillos',
  {
    id: serial().primaryKey().notNull(),
    categoriaId: integer('categoria_id').notNull(),
    subcategoriaId: integer('subcategoria_id'),
    codigo: varchar({ length: 30 }),
    nombre: varchar({ length: 150 }).notNull(),
    descripcion: text(),
    descripcionCorta: varchar('descripcion_corta', { length: 255 }),
    imagenUrl: text('imagen_url'),
    precio: numeric({ precision: 10, scale: 2 }).notNull(),
    precioCosto: numeric('precio_costo', { precision: 10, scale: 2 }),
    tiempoPreparacion: integer('tiempo_preparacion'),
    esVegetariano: boolean('es_vegetariano').default(false),
    esVegano: boolean('es_vegano').default(false),
    esSinGluten: boolean('es_sin_gluten').default(false),
    esPicante: boolean('es_picante').default(false),
    nivelPicante: smallint('nivel_picante'),
    esPopular: boolean('es_popular').default(false),
    esNuevo: boolean('es_nuevo').default(false),
    esDelChef: boolean('es_del_chef').default(false),
    disponible: boolean().default(true),
    disponibleTakeout: boolean('disponible_takeout').default(true),
    orden: smallint().default(0),
    // Producto de inventario que se descuenta con cada venta (cajitas); sin él, no se controla.
    inventarioProductoId: integer('inventario_producto_id').references(
      (): AnyPgColumn => inventarioProductos.id,
      { onDelete: 'set null' },
    ),
    notasCocina: text('notas_cocina'),
    fechaAlta: date('fecha_alta').default(sql`CURRENT_DATE`),
    creadoEn: timestamp('creado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
    actualizadoEn: timestamp('actualizado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
  },
  (table) => [
    index('idx_platillos_subcategoria_id').using(
      'btree',
      table.subcategoriaId.asc().nullsLast(),
    ),
    index('idx_platillos_categoria').using(
      'btree',
      table.categoriaId.asc().nullsLast().op('int4_ops'),
    ),
    index('idx_platillos_disponible').using(
      'btree',
      table.disponible.asc().nullsLast().op('bool_ops'),
    ),
    foreignKey({
      columns: [table.categoriaId],
      foreignColumns: [categoriasMenu.id],
      name: 'platillos_categoria_id_fkey',
    }),
    foreignKey({
      columns: [table.subcategoriaId],
      foreignColumns: [subcategoriasMenu.id],
      name: 'platillos_subcategoria_id_fkey',
    }),
    unique('platillos_codigo_key').on(table.codigo),
    check(
      'platillos_nivel_picante_check',
      sql`(nivel_picante >= 0) AND (nivel_picante <= 5)`,
    ),
  ],
);

export const roles = pgTable(
  'roles',
  {
    id: serial().primaryKey().notNull(),
    name: varchar({ length: 50 }).notNull(),
    permissions: jsonb(),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at', { mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [unique('roles_name_key').on(table.name)],
);

export const departamentos = pgTable(
  'departamentos',
  {
    id: serial().primaryKey().notNull(),
    nombre: varchar({ length: 100 }).notNull(),
    descripcion: text(),
    activo: boolean().default(true),
  },
  (table) => [unique('departamentos_nombre_key').on(table.nombre)],
);

export const puestos = pgTable(
  'puestos',
  {
    id: serial().primaryKey().notNull(),
    departamentoId: integer('departamento_id').notNull(),
    nombre: varchar({ length: 100 }).notNull(),
    descripcion: text(),
    nivel: smallint().default(1),
    salarioBase: numeric('salario_base', { precision: 10, scale: 2 }),
    activo: boolean().default(true),
  },
  (table) => [
    index('idx_puestos_departamento_id').using(
      'btree',
      table.departamentoId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.departamentoId],
      foreignColumns: [departamentos.id],
      name: 'puestos_departamento_id_fkey',
    }),
  ],
);

export const empleados = pgTable(
  'empleados',
  {
    id: uuid()
      .default(sql`uuid_generate_v4()`)
      .primaryKey()
      .notNull(),
    userId: integer('user_id'),
    puestoId: integer('puesto_id'),
    numeroEmpleado: varchar('numero_empleado', { length: 20 }),
    fotoUrl: text('foto_url'),
    fechaNacimiento: date('fecha_nacimiento'),
    genero: varchar({ length: 20 }),
    estadoCivil: varchar('estado_civil', { length: 20 }),
    curp: varchar({ length: 18 }),
    nss: varchar({ length: 15 }),
    rfcEmpleado: varchar('rfc_empleado', { length: 13 }),
    telefonoEmergencia: varchar('telefono_emergencia', { length: 20 }),
    contactoEmergencia: varchar('contacto_emergencia', { length: 150 }),
    direccionEmpleado: text('direccion_empleado'),
    fechaIngreso: date('fecha_ingreso'),
    fechaBaja: date('fecha_baja'),
    tipoContrato: varchar('tipo_contrato', { length: 50 }),
    jornada: varchar({ length: 30 }),
    salarioMensual: numeric('salario_mensual', { precision: 10, scale: 2 }),
    banco: varchar({ length: 80 }),
    clabeInterbancaria: varchar('clabe_interbancaria', { length: 18 }),
    activo: boolean().default(true),
    notas: text(),
    creadoEn: timestamp('creado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
    actualizadoEn: timestamp('actualizado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
    nombre: varchar({ length: 120 }),
  },
  (table) => [
    index('idx_empleados_puesto_id').using(
      'btree',
      table.puestoId.asc().nullsLast(),
    ),
    index('idx_empleados_user').using(
      'btree',
      table.userId.asc().nullsLast().op('int4_ops'),
    ),
    foreignKey({
      columns: [table.puestoId],
      foreignColumns: [puestos.id],
      name: 'empleados_puesto_id_fkey',
    }),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'empleados_user_id_fkey',
    }).onDelete('set null'),
    unique('empleados_user_id_key').on(table.userId),
    unique('empleados_numero_empleado_key').on(table.numeroEmpleado),
    unique('empleados_curp_key').on(table.curp),
    unique('empleados_nss_key').on(table.nss),
    unique('empleados_rfc_empleado_key').on(table.rfcEmpleado),
  ],
);

export const variantesPlatillo = pgTable(
  'variantes_platillo',
  {
    id: serial().primaryKey().notNull(),
    platilloId: integer('platillo_id').notNull(),
    nombre: varchar({ length: 100 }).notNull(),
    precioExtra: numeric('precio_extra', { precision: 10, scale: 2 }).default(
      '0',
    ),
    precioTotal: numeric('precio_total', { precision: 10, scale: 2 }),
    disponible: boolean().default(true),
    orden: smallint().default(0),
  },
  (table) => [
    index('idx_variantes_platillo_platillo_id').using(
      'btree',
      table.platilloId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.platilloId],
      foreignColumns: [platillos.id],
      name: 'variantes_platillo_platillo_id_fkey',
    }).onDelete('cascade'),
  ],
);

export const backups = pgTable('backups', {
  id: serial().primaryKey().notNull(),
  name: varchar({ length: 255 }).notNull(),
  // You can use { mode: "bigint" } if numbers are exceeding js number limitations
  sizeBytes: bigint('size_bytes', { mode: 'number' }).default(0).notNull(),
  driveFileId: varchar('drive_file_id', { length: 255 }),
  driveUrl: text('drive_url'),
  type: varchar({ length: 10 }).default('manual').notNull(),
  status: varchar({ length: 10 }).default('ok').notNull(),
  errorMessage: text('error_message'),
  tables: jsonb(),
  rowCount: integer('row_count').default(0).notNull(),
  createdAt: timestamp('created_at', { mode: 'string' }).defaultNow().notNull(),
});

export const nomina = pgTable(
  'nomina',
  {
    id: serial().primaryKey().notNull(),
    empleadoId: uuid('empleado_id').notNull(),
    periodoInicio: date('periodo_inicio').notNull(),
    periodoFin: date('periodo_fin').notNull(),
    diasTrabajados: numeric('dias_trabajados', { precision: 5, scale: 2 }),
    horasExtra: numeric('horas_extra', { precision: 6, scale: 2 }).default('0'),
    salarioBase: numeric('salario_base', { precision: 10, scale: 2 }).notNull(),
    bonos: numeric({ precision: 10, scale: 2 }).default('0'),
    propinas: numeric({ precision: 10, scale: 2 }).default('0'),
    descuentoImss: numeric('descuento_imss', {
      precision: 10,
      scale: 2,
    }).default('0'),
    descuentoIsr: numeric('descuento_isr', { precision: 10, scale: 2 }).default(
      '0',
    ),
    otrosDescuentos: numeric('otros_descuentos', {
      precision: 10,
      scale: 2,
    }).default('0'),
    totalPercepciones: numeric('total_percepciones', {
      precision: 10,
      scale: 2,
    }),
    totalDeducciones: numeric('total_deducciones', { precision: 10, scale: 2 }),
    netoPagar: numeric('neto_pagar', { precision: 10, scale: 2 }),
    pagado: boolean().default(false),
    fechaPago: date('fecha_pago'),
    metodoPago: varchar('metodo_pago', { length: 50 }),
    comprobanteUrl: text('comprobante_url'),
    creadoEn: timestamp('creado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
  },
  (table) => [
    index('idx_nomina_empleado_id').using(
      'btree',
      table.empleadoId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.empleadoId],
      foreignColumns: [empleados.id],
      name: 'nomina_empleado_id_fkey',
    }),
  ],
);

export const modificadores = pgTable(
  'modificadores',
  {
    id: serial().primaryKey().notNull(),
    grupoId: integer('grupo_id').notNull(),
    nombre: varchar({ length: 100 }).notNull(),
    precioExtra: numeric('precio_extra', { precision: 10, scale: 2 }).default(
      '0',
    ),
    disponible: boolean().default(true),
    orden: smallint().default(0),
  },
  (table) => [
    index('idx_modificadores_grupo_id').using(
      'btree',
      table.grupoId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.grupoId],
      foreignColumns: [gruposModificadores.id],
      name: 'modificadores_grupo_id_fkey',
    }).onDelete('cascade'),
  ],
);

export const gruposModificadores = pgTable('grupos_modificadores', {
  id: serial().primaryKey().notNull(),
  nombre: varchar({ length: 100 }).notNull(),
  tipo: varchar({ length: 20 }).default('single'),
  minimo: smallint().default(0),
  maximo: smallint().default(1),
  obligatorio: boolean().default(false),
  activo: boolean().default(true),
});

export const ingredientes = pgTable(
  'ingredientes',
  {
    id: serial().primaryKey().notNull(),
    categoriaId: integer('categoria_id'),
    nombre: varchar({ length: 150 }).notNull(),
    descripcion: text(),
    unidadCompraId: integer('unidad_compra_id').notNull(),
    unidadUsoId: integer('unidad_uso_id').notNull(),
    factorConversion: numeric('factor_conversion', {
      precision: 10,
      scale: 4,
    }).default('1'),
    precioUnitario: numeric('precio_unitario', { precision: 10, scale: 4 }),
    stockMinimo: numeric('stock_minimo', { precision: 10, scale: 3 }).default(
      '0',
    ),
    stockMaximo: numeric('stock_maximo', { precision: 10, scale: 3 }),
    stockActual: numeric('stock_actual', { precision: 10, scale: 3 }).default(
      '0',
    ),
    puntoReorden: numeric('punto_reorden', { precision: 10, scale: 3 }),
    esAlergeno: boolean('es_alergeno').default(false),
    alergenoId: integer('alergeno_id'),
    perecedero: boolean().default(false),
    diasCaducidad: integer('dias_caducidad'),
    codigoBarras: varchar('codigo_barras', { length: 50 }),
    activo: boolean().default(true),
    creadoEn: timestamp('creado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
    actualizadoEn: timestamp('actualizado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
  },
  (table) => [
    index('idx_ingredientes_alergeno_id').using(
      'btree',
      table.alergenoId.asc().nullsLast(),
    ),
    index('idx_ingredientes_categoria_id').using(
      'btree',
      table.categoriaId.asc().nullsLast(),
    ),
    index('idx_ingredientes_unidad_compra_id').using(
      'btree',
      table.unidadCompraId.asc().nullsLast(),
    ),
    index('idx_ingredientes_unidad_uso_id').using(
      'btree',
      table.unidadUsoId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.alergenoId],
      foreignColumns: [alergenos.id],
      name: 'ingredientes_alergeno_id_fkey',
    }),
    foreignKey({
      columns: [table.categoriaId],
      foreignColumns: [categoriasIngrediente.id],
      name: 'ingredientes_categoria_id_fkey',
    }),
    foreignKey({
      columns: [table.unidadCompraId],
      foreignColumns: [unidadesMedida.id],
      name: 'ingredientes_unidad_compra_id_fkey',
    }),
    foreignKey({
      columns: [table.unidadUsoId],
      foreignColumns: [unidadesMedida.id],
      name: 'ingredientes_unidad_uso_id_fkey',
    }),
  ],
);

export const proveedores = pgTable(
  'proveedores',
  {
    id: serial().primaryKey().notNull(),
    nombre: varchar({ length: 150 }).notNull(),
    nombreContacto: varchar('nombre_contacto', { length: 150 }),
    rfc: varchar({ length: 20 }),
    email: varchar({ length: 150 }),
    telefono: varchar({ length: 20 }),
    whatsapp: varchar({ length: 20 }),
    sitioWeb: varchar('sitio_web', { length: 255 }),
    direccion: text(),
    ciudad: varchar({ length: 100 }),
    diasCredito: integer('dias_credito').default(0),
    calificacion: numeric({ precision: 3, scale: 1 }),
    activo: boolean().default(true),
    notas: text(),
    creadoEn: timestamp('creado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
    actualizadoEn: timestamp('actualizado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
  },
  () => [
    check(
      'proveedores_calificacion_check',
      sql`(calificacion >= (0)::numeric) AND (calificacion <= (5)::numeric)`,
    ),
  ],
);

export const unidadesMedida = pgTable(
  'unidades_medida',
  {
    id: serial().primaryKey().notNull(),
    nombre: varchar({ length: 50 }).notNull(),
    abreviatura: varchar({ length: 10 }).notNull(),
    tipo: varchar({ length: 20 }),
  },
  (table) => [
    unique('unidades_medida_nombre_key').on(table.nombre),
    unique('unidades_medida_abreviatura_key').on(table.abreviatura),
  ],
);

export const categoriasIngrediente = pgTable(
  'categorias_ingrediente',
  {
    id: serial().primaryKey().notNull(),
    nombre: varchar({ length: 100 }).notNull(),
    icono: varchar({ length: 50 }),
  },
  (table) => [unique('categorias_ingrediente_nombre_key').on(table.nombre)],
);

export const areasSalon = pgTable(
  'areas_salon',
  {
    id: serial().primaryKey().notNull(),
    nombre: varchar({ length: 100 }).notNull(),
    descripcion: text(),
    capacidad: integer(),
    piso: smallint().default(1),
    activa: boolean().default(true),
    imagenUrl: text('imagen_url'),
  },
  (table) => [unique('areas_salon_nombre_key').on(table.nombre)],
);

export const mesas = pgTable(
  'mesas',
  {
    id: serial().primaryKey().notNull(),
    areaId: integer('area_id'),
    numero: varchar({ length: 10 }).notNull(),
    nombre: varchar({ length: 50 }),
    capacidad: smallint().notNull(),
    forma: varchar({ length: 20 }).default('cuadrada'),
    posicionX: integer('posicion_x'),
    posicionY: integer('posicion_y'),
    qrCodeUrl: text('qr_code_url'),
    activa: boolean().default(true),
  },
  (table) => [
    index('idx_mesas_area_id').using('btree', table.areaId.asc().nullsLast()),
    foreignKey({
      columns: [table.areaId],
      foreignColumns: [areasSalon.id],
      name: 'mesas_area_id_fkey',
    }),
    unique('mesas_numero_key').on(table.numero),
  ],
);

export const metodosPago = pgTable(
  'metodos_pago',
  {
    id: serial().primaryKey().notNull(),
    nombre: varchar({ length: 80 }).notNull(),
    tipo: varchar({ length: 30 }),
    activo: boolean().default(true),
    aplicaPropina: boolean('aplica_propina').default(true),
    comisionPct: numeric('comision_pct', { precision: 5, scale: 3 }).default(
      '0',
    ),
  },
  (table) => [unique('metodos_pago_nombre_key').on(table.nombre)],
);

export const categoriasGasto = pgTable(
  'categorias_gasto',
  {
    id: serial().primaryKey().notNull(),
    nombre: varchar({ length: 100 }).notNull(),
    tipo: varchar({ length: 20 }).default('variable'),
  },
  (table) => [unique('categorias_gasto_nombre_key').on(table.nombre)],
);

export const subcategoriasMenu = pgTable(
  'subcategorias_menu',
  {
    id: serial().primaryKey().notNull(),
    categoriaId: integer('categoria_id').notNull(),
    nombre: varchar({ length: 100 }).notNull(),
    orden: smallint().default(0),
    activa: boolean().default(true),
  },
  (table) => [
    index('idx_subcategorias_menu_categoria_id').using(
      'btree',
      table.categoriaId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.categoriaId],
      foreignColumns: [categoriasMenu.id],
      name: 'subcategorias_menu_categoria_id_fkey',
    }).onDelete('cascade'),
  ],
);

export const logsAuditoria = pgTable(
  'logs_auditoria',
  {
    id: bigserial({ mode: 'bigint' }).primaryKey().notNull(),
    userId: integer('user_id'),
    tabla: varchar({ length: 80 }),
    registroId: varchar('registro_id', { length: 80 }),
    accion: varchar({ length: 20 }).notNull(),
    datosAntes: jsonb('datos_antes'),
    datosDespues: jsonb('datos_despues'),
    ipAddress: inet('ip_address'),
    userAgent: text('user_agent'),
    creadoEn: timestamp('creado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
  },
  (table) => [
    index('idx_logs_fecha').using(
      'btree',
      table.creadoEn.asc().nullsLast().op('timestamptz_ops'),
    ),
    index('idx_logs_user').using(
      'btree',
      table.userId.asc().nullsLast().op('int4_ops'),
    ),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'logs_auditoria_user_id_fkey',
    }).onDelete('set null'),
  ],
);

export const combos = pgTable('combos', {
  id: serial().primaryKey().notNull(),
  nombre: varchar({ length: 150 }).notNull(),
  descripcion: text(),
  precio: numeric({ precision: 10, scale: 2 }).notNull(),
  precioRegular: numeric('precio_regular', { precision: 10, scale: 2 }),
  imagenUrl: text('imagen_url'),
  disponible: boolean().default(true),
  fechaInicio: date('fecha_inicio'),
  fechaFin: date('fecha_fin'),
  creadoEn: timestamp('creado_en', {
    withTimezone: true,
    mode: 'string',
  }).defaultNow(),
});

export const menusDelDia = pgTable('menus_del_dia', {
  id: serial().primaryKey().notNull(),
  nombre: varchar({ length: 150 }).notNull(),
  fecha: date().notNull(),
  precio: numeric({ precision: 10, scale: 2 }).notNull(),
  incluyeBebida: boolean('incluye_bebida').default(false),
  incluyePostre: boolean('incluye_postre').default(false),
  disponible: boolean().default(true),
  notas: text(),
  creadoEn: timestamp('creado_en', {
    withTimezone: true,
    mode: 'string',
  }).defaultNow(),
});

export const cupones = pgTable(
  'cupones',
  {
    id: serial().primaryKey().notNull(),
    codigo: varchar({ length: 30 }).notNull(),
    nombre: varchar({ length: 150 }).notNull(),
    descripcion: text(),
    tipo: varchar({ length: 30 }).notNull(),
    valor: numeric({ precision: 10, scale: 2 }),
    minimoCompra: numeric('minimo_compra', { precision: 10, scale: 2 }).default(
      '0',
    ),
    maximoDescuento: numeric('maximo_descuento', { precision: 10, scale: 2 }),
    usosMaximos: integer('usos_maximos'),
    usosPorCliente: smallint('usos_por_cliente').default(1),
    usosActuales: integer('usos_actuales').default(0),
    fechaInicio: date('fecha_inicio'),
    fechaFin: date('fecha_fin'),
    activo: boolean().default(true),
    creadoEn: timestamp('creado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
  },
  (table) => [unique('cupones_codigo_key').on(table.codigo)],
);

export const estacionesCocina = pgTable(
  'estaciones_cocina',
  {
    id: serial().primaryKey().notNull(),
    nombre: varchar({ length: 80 }).notNull(),
    descripcion: text(),
    impresora: varchar({ length: 80 }),
    color: char({ length: 7 }),
    activa: boolean().default(true),
  },
  (table) => [unique('estaciones_cocina_nombre_key').on(table.nombre)],
);

export const ordenes = pgTable(
  'ordenes',
  {
    id: uuid()
      .default(sql`uuid_generate_v4()`)
      .primaryKey()
      .notNull(),
    folio: varchar({ length: 30 }),
    tipo: varchar({ length: 30 }).default('mesa').notNull(),
    mesaId: integer('mesa_id'),
    clienteId: uuid('cliente_id'),
    reservacionId: uuid('reservacion_id'),
    atendidoPor: integer('atendido_por'),
    numComensales: smallint('num_comensales').default(1),
    estatus: varchar({ length: 30 }).default('abierta'),
    subtotal: numeric({ precision: 12, scale: 2 }).default('0'),
    descuentos: numeric({ precision: 12, scale: 2 }).default('0'),
    impuestos: numeric({ precision: 12, scale: 2 }).default('0'),
    propina: numeric({ precision: 12, scale: 2 }).default('0'),
    total: numeric({ precision: 12, scale: 2 }).default('0'),
    notasCliente: text('notas_cliente'),
    notasCocina: text('notas_cocina'),
    prioridad: smallint().default(0),
    tiempoApertura: timestamp('tiempo_apertura', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
    tiempoCierre: timestamp('tiempo_cierre', {
      withTimezone: true,
      mode: 'string',
    }),
    creadoEn: timestamp('creado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
    actualizadoEn: timestamp('actualizado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
    direccionEnvioId: integer('direccion_envio_id'), // 👈 NUEVO
    // Datos sintéticos del modelo de cancelaciones (no-show); no los escribe el API.
    probCancelacionSintetica: numeric('prob_cancelacion_sintetica'),
    cancelacionSintetica: boolean('cancelacion_sintetica'),
    // Motivo de cancelación (2026-11-05-motivo-cancelacion.sql); nulo en las cancelaciones antiguas.
    motivoCancelacion: varchar('motivo_cancelacion', { length: 300 }),
    canceladoPor: integer('cancelado_por').references(
      (): AnyPgColumn => users.id,
      { onDelete: 'set null' },
    ),
    canceladoEn: timestamp('cancelado_en', {
      withTimezone: true,
      mode: 'string',
    }),
    // Pedido de mesa (2026-12-04-confirmaciones-y-existencias.sql): el mesero lo confirma en la
    // mesa antes de que pase a cocina y después el cliente confirma que se lo confirmaron.
    confirmadoMeseroEn: timestamp('confirmado_mesero_en', {
      withTimezone: true,
      mode: 'string',
    }),
    confirmadoMeseroPor: integer('confirmado_mesero_por').references(
      (): AnyPgColumn => users.id,
      { onDelete: 'set null' },
    ),
    confirmadoClienteEn: timestamp('confirmado_cliente_en', {
      withTimezone: true,
      mode: 'string',
    }),
    // Ya se restaron del inventario los platillos ligados (cajitas); al cancelar se devuelven.
    inventarioDescontado: boolean('inventario_descontado')
      .default(false)
      .notNull(),
  },
  (table) => [
    index('idx_ordenes_cancelado_por').using(
      'btree',
      table.canceladoPor.asc().nullsLast(),
    ),
    index('idx_ordenes_cliente_id').using(
      'btree',
      table.clienteId.asc().nullsLast(),
    ),
    index('idx_ordenes_direccion_envio_id').using(
      'btree',
      table.direccionEnvioId.asc().nullsLast(),
    ),
    index('idx_ordenes_reservacion_id').using(
      'btree',
      table.reservacionId.asc().nullsLast(),
    ),
    index('idx_ordenes_atendido_por').using(
      'btree',
      table.atendidoPor.asc().nullsLast().op('int4_ops'),
    ),
    index('idx_ordenes_estatus').using(
      'btree',
      table.estatus.asc().nullsLast().op('text_ops'),
    ),
    index('idx_ordenes_fecha').using(
      'btree',
      table.creadoEn.asc().nullsLast().op('timestamptz_ops'),
    ),
    index('idx_ordenes_mesa').using(
      'btree',
      table.mesaId.asc().nullsLast().op('int4_ops'),
    ),
    foreignKey({
      columns: [table.atendidoPor],
      foreignColumns: [users.id],
      name: 'ordenes_atendido_por_fkey',
    }).onDelete('set null'),
    foreignKey({
      columns: [table.clienteId],
      foreignColumns: [clientes.id],
      name: 'ordenes_cliente_id_fkey',
    }),
    foreignKey({
      columns: [table.mesaId],
      foreignColumns: [mesas.id],
      name: 'ordenes_mesa_id_fkey',
    }),
    foreignKey({
      columns: [table.reservacionId],
      foreignColumns: [reservaciones.id],
      name: 'ordenes_reservacion_id_fkey',
    }),
    unique('ordenes_folio_key').on(table.folio),
    foreignKey({
      columns: [table.direccionEnvioId],
      foreignColumns: [direccionesCliente.id],
      name: 'ordenes_direccion_envio_id_fkey',
    }).onDelete('set null'),
  ],
);

export const pagos = pgTable(
  'pagos',
  {
    id: serial().primaryKey().notNull(),
    ordenId: uuid('orden_id').notNull(),
    metodoPagoId: integer('metodo_pago_id').notNull(),
    monto: numeric({ precision: 12, scale: 2 }).notNull(),
    cambio: numeric({ precision: 12, scale: 2 }).default('0'),
    referencia: varchar({ length: 100 }),
    propina: numeric({ precision: 12, scale: 2 }).default('0'),
    cobradoPor: integer('cobrado_por'),
    estatus: varchar({ length: 20 }).default('completado'),
    creadoEn: timestamp('creado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
    pasarela: varchar({ length: 30 }), // 👈 NUEVO
    idTransaccionPasarela: varchar('id_transaccion_pasarela', { length: 255 }), // 👈 NUEVO
  },
  (table) => [
    index('idx_pagos_cobrado_por').using(
      'btree',
      table.cobradoPor.asc().nullsLast(),
    ),
    index('idx_pagos_metodo_pago_id').using(
      'btree',
      table.metodoPagoId.asc().nullsLast(),
    ),
    index('idx_pagos_orden').using(
      'btree',
      table.ordenId.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.cobradoPor],
      foreignColumns: [users.id],
      name: 'pagos_cobrado_por_fkey',
    }).onDelete('set null'),
    foreignKey({
      columns: [table.metodoPagoId],
      foreignColumns: [metodosPago.id],
      name: 'pagos_metodo_pago_id_fkey',
    }),
    foreignKey({
      columns: [table.ordenId],
      foreignColumns: [ordenes.id],
      name: 'pagos_orden_id_fkey',
    }),
  ],
);
export const estatusMesa = pgTable(
  'estatus_mesa',
  {
    id: serial().primaryKey().notNull(),
    mesaId: integer('mesa_id').notNull(),
    estatus: varchar({ length: 30 }).default('disponible'),
    ordenId: uuid('orden_id'),
    actualizadoEn: timestamp('actualizado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
  },
  (table) => [
    index('idx_estatus_mesa_orden_id').using(
      'btree',
      table.ordenId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.mesaId],
      foreignColumns: [mesas.id],
      name: 'estatus_mesa_mesa_id_fkey',
    }),
    foreignKey({
      columns: [table.ordenId],
      foreignColumns: [ordenes.id],
      name: 'fk_estatus_mesa_orden',
    }).onDelete('set null'),
    unique('estatus_mesa_mesa_id_key').on(table.mesaId),
  ],
);

export const cierresCaja = pgTable(
  'cierres_caja',
  {
    id: serial().primaryKey().notNull(),
    userId: integer('user_id'),
    fechaApertura: timestamp('fecha_apertura', {
      withTimezone: true,
      mode: 'string',
    }).notNull(),
    fechaCierre: timestamp('fecha_cierre', {
      withTimezone: true,
      mode: 'string',
    }),
    fondoInicial: numeric('fondo_inicial', { precision: 12, scale: 2 }).default(
      '0',
    ),
    efectivoVentas: numeric('efectivo_ventas', {
      precision: 12,
      scale: 2,
    }).default('0'),
    tarjetaVentas: numeric('tarjeta_ventas', {
      precision: 12,
      scale: 2,
    }).default('0'),
    digitalVentas: numeric('digital_ventas', {
      precision: 12,
      scale: 2,
    }).default('0'),
    totalVentas: numeric('total_ventas', { precision: 12, scale: 2 }).default(
      '0',
    ),
    efectivoContado: numeric('efectivo_contado', { precision: 12, scale: 2 }),
    diferencia: numeric({ precision: 12, scale: 2 }),
    propinas: numeric({ precision: 12, scale: 2 }).default('0'),
    notas: text(),
    estatus: varchar({ length: 20 }).default('abierto'),
  },
  (table) => [
    index('idx_cierres_caja_user_id').using(
      'btree',
      table.userId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'cierres_caja_user_id_fkey',
    }).onDelete('set null'),
  ],
);

export const facturas = pgTable(
  'facturas',
  {
    id: uuid()
      .default(sql`uuid_generate_v4()`)
      .primaryKey()
      .notNull(),
    ordenId: uuid('orden_id').notNull(),
    userId: integer('user_id'),
    folioFiscal: varchar('folio_fiscal', { length: 50 }),
    serie: varchar({ length: 5 }),
    folio: varchar({ length: 20 }),
    rfcEmisor: varchar('rfc_emisor', { length: 13 }),
    rfcReceptor: varchar('rfc_receptor', { length: 13 }).notNull(),
    razonSocial: varchar('razon_social', { length: 200 }).notNull(),
    usoCfdi: varchar('uso_cfdi', { length: 10 }),
    regimenFiscal: varchar('regimen_fiscal', { length: 50 }),
    subtotal: numeric({ precision: 12, scale: 2 }),
    iva: numeric({ precision: 12, scale: 2 }),
    total: numeric({ precision: 12, scale: 2 }),
    xmlUrl: text('xml_url'),
    pdfUrl: text('pdf_url'),
    estatus: varchar({ length: 20 }).default('vigente'),
    fechaEmision: timestamp('fecha_emision', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
    fechaCancelacion: timestamp('fecha_cancelacion', {
      withTimezone: true,
      mode: 'string',
    }),
    facturapiInvoiceId: varchar('facturapi_invoice_id', { length: 100 }), // 👈 NUEVO
  },
  (table) => [
    index('idx_facturas_orden_id').using(
      'btree',
      table.ordenId.asc().nullsLast(),
    ),
    index('idx_facturas_user_id').using(
      'btree',
      table.userId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.ordenId],
      foreignColumns: [ordenes.id],
      name: 'facturas_orden_id_fkey',
    }),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'facturas_user_id_fkey',
    }).onDelete('set null'),
    unique('facturas_folio_fiscal_key').on(table.folioFiscal),
  ],
);

export const reservaciones = pgTable(
  'reservaciones',
  {
    id: uuid()
      .default(sql`uuid_generate_v4()`)
      .primaryKey()
      .notNull(),
    mesaId: integer('mesa_id'),
    userId: integer('user_id'),
    clienteNombre: varchar('cliente_nombre', { length: 150 }).notNull(),
    clienteTelefono: varchar('cliente_telefono', { length: 20 }),
    clienteEmail: varchar('cliente_email', { length: 150 }),
    fechaHora: timestamp('fecha_hora', {
      withTimezone: true,
      mode: 'string',
    }).notNull(),
    duracionMin: integer('duracion_min').default(90),
    numComensales: smallint('num_comensales').notNull(),
    ocasion: varchar({ length: 80 }),
    peticionesEspeciales: text('peticiones_especiales'),
    estatus: varchar({ length: 30 }).default('confirmada'),
    canal: varchar({ length: 30 }).default('telefono'),
    recordatorioEnviado: boolean('recordatorio_enviado').default(false),
    noShow: boolean('no_show').default(false),
    depositoRequerido: numeric('deposito_requerido', {
      precision: 10,
      scale: 2,
    }).default('0'),
    depositoPagado: numeric('deposito_pagado', {
      precision: 10,
      scale: 2,
    }).default('0'),
    notas: text(),
    creadoEn: timestamp('creado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
    actualizadoEn: timestamp('actualizado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
    // Marca de las reservas sintéticas del modelo de no-show; no la escribe el API.
    esSintetica: boolean('es_sintetica'),
    // Motivo de cancelación (2026-11-05-motivo-cancelacion.sql); nulo en las cancelaciones antiguas.
    motivoCancelacion: varchar('motivo_cancelacion', { length: 300 }),
    canceladoPor: integer('cancelado_por').references(
      (): AnyPgColumn => users.id,
      { onDelete: 'set null' },
    ),
    canceladoEn: timestamp('cancelado_en', {
      withTimezone: true,
      mode: 'string',
    }),
  },
  (table) => [
    index('idx_reservaciones_cancelado_por').using(
      'btree',
      table.canceladoPor.asc().nullsLast(),
    ),
    index('idx_reservaciones_mesa_id').using(
      'btree',
      table.mesaId.asc().nullsLast(),
    ),
    index('idx_reservaciones_user_id').using(
      'btree',
      table.userId.asc().nullsLast(),
    ),
    index('idx_reservaciones_fecha').using(
      'btree',
      table.fechaHora.asc().nullsLast().op('timestamptz_ops'),
    ),
    foreignKey({
      columns: [table.mesaId],
      foreignColumns: [mesas.id],
      name: 'reservaciones_mesa_id_fkey',
    }),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'reservaciones_user_id_fkey',
    }).onDelete('set null'),
  ],
);

export const reembolsos = pgTable(
  'reembolsos',
  {
    id: serial().primaryKey().notNull(),
    pagoId: integer('pago_id').notNull(),
    monto: numeric({ precision: 12, scale: 2 }).notNull(),
    motivo: text(),
    aprobadoPor: integer('aprobado_por'),
    metodoDevolucion: varchar('metodo_devolucion', { length: 50 }),
    referencia: varchar({ length: 100 }),
    creadoEn: timestamp('creado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
  },
  (table) => [
    index('idx_reembolsos_aprobado_por').using(
      'btree',
      table.aprobadoPor.asc().nullsLast(),
    ),
    index('idx_reembolsos_pago_id').using(
      'btree',
      table.pagoId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.aprobadoPor],
      foreignColumns: [users.id],
      name: 'reembolsos_aprobado_por_fkey',
    }).onDelete('set null'),
    foreignKey({
      columns: [table.pagoId],
      foreignColumns: [pagos.id],
      name: 'reembolsos_pago_id_fkey',
    }),
  ],
);

export const clientes = pgTable(
  'clientes',
  {
    id: uuid()
      .default(sql`uuid_generate_v4()`)
      .primaryKey()
      .notNull(),
    userId: integer('user_id'),
    rfc: varchar({ length: 13 }),
    razonSocial: varchar('razon_social', { length: 200 }),
    requiereFactura: boolean('requiere_factura').default(false),
    stripeCustomerId: text('stripe_customer_id'), // 👈 NUEVO
    fechaNacimiento: date('fecha_nacimiento'),
    sexo: varchar({ length: 10 }),
    ciudad: varchar({ length: 60 }),
    colonia: varchar({ length: 80 }),
    codigoPostal: varchar('codigo_postal', { length: 5 }),
    alergias: varchar({ length: 120 }),
    notas: text(),
    creadoEn: timestamp('creado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
    actualizadoEn: timestamp('actualizado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
  },
  (table) => [
    index('idx_clientes_user').using(
      'btree',
      table.userId.asc().nullsLast().op('int4_ops'),
    ),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: 'clientes_user_id_fkey',
    }).onDelete('set null'),
    unique('clientes_user_id_key').on(table.userId),
  ],
);

export const metodosPagoGuardados = pgTable(
  'metodos_pago_guardados',
  {
    id: uuid()
      .default(sql`uuid_generate_v4()`)
      .primaryKey()
      .notNull(),
    clienteId: uuid('cliente_id').notNull(),
    pasarela: varchar({ length: 30 }).notNull(),
    stripeCustomerId: varchar('stripe_customer_id', { length: 255 }).notNull(),
    stripePaymentMethodId: varchar('stripe_payment_method_id', {
      length: 255,
    }).notNull(),
    marca: varchar({ length: 20 }),
    ultimos4: varchar('ultimos_4', { length: 4 }),
    mesExpiracion: smallint('mes_expiracion'),
    anioExpiracion: smallint('anio_expiracion'),
    esPrincipal: boolean('es_principal').default(false),
    creadoEn: timestamp('creado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
  },
  (table) => [
    index('idx_metodos_pago_guardados_cliente_id').using(
      'btree',
      table.clienteId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.clienteId],
      foreignColumns: [clientes.id],
      name: 'metodos_pago_guardados_cliente_id_fkey',
    }).onDelete('cascade'),
  ],
);
export const perfilesFacturacion = pgTable(
  'perfiles_facturacion',
  {
    id: uuid()
      .default(sql`uuid_generate_v4()`)
      .primaryKey()
      .notNull(),
    clienteId: uuid('cliente_id').notNull(),
    rfc: varchar({ length: 13 }).notNull(),
    razonSocial: varchar('razon_social', { length: 200 }).notNull(),
    usoCfdi: varchar('uso_cfdi', { length: 10 }).notNull(),
    regimenFiscal: varchar('regimen_fiscal', { length: 50 }).notNull(),
    codigoPostalFiscal: varchar('codigo_postal_fiscal', {
      length: 5,
    }).notNull(),
    email: varchar({ length: 150 }),
    esPrincipal: boolean('es_principal').default(false),
    creadoEn: timestamp('creado_en', {
      withTimezone: true,
      mode: 'string',
    }).defaultNow(),
  },
  (table) => [
    index('idx_perfiles_facturacion_cliente_id').using(
      'btree',
      table.clienteId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.clienteId],
      foreignColumns: [clientes.id],
      name: 'perfiles_facturacion_cliente_id_fkey',
    }).onDelete('cascade'),
  ],
);
export const categoriasEstacion = pgTable(
  'categorias_estacion',
  {
    estacionId: integer('estacion_id').notNull(),
    categoriaId: integer('categoria_id').notNull(),
  },
  (table) => [
    index('idx_categorias_estacion_categoria_id').using(
      'btree',
      table.categoriaId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.categoriaId],
      foreignColumns: [categoriasMenu.id],
      name: 'categorias_estacion_categoria_id_fkey',
    }),
    foreignKey({
      columns: [table.estacionId],
      foreignColumns: [estacionesCocina.id],
      name: 'categorias_estacion_estacion_id_fkey',
    }),
    primaryKey({
      columns: [table.estacionId, table.categoriaId],
      name: 'categorias_estacion_pkey',
    }),
  ],
);

export const platillosModificadores = pgTable(
  'platillos_modificadores',
  {
    platilloId: integer('platillo_id').notNull(),
    grupoId: integer('grupo_id').notNull(),
  },
  (table) => [
    index('idx_platillos_modificadores_grupo_id').using(
      'btree',
      table.grupoId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.grupoId],
      foreignColumns: [gruposModificadores.id],
      name: 'platillos_modificadores_grupo_id_fkey',
    }),
    foreignKey({
      columns: [table.platilloId],
      foreignColumns: [platillos.id],
      name: 'platillos_modificadores_platillo_id_fkey',
    }).onDelete('cascade'),
    primaryKey({
      columns: [table.platilloId, table.grupoId],
      name: 'platillos_modificadores_pkey',
    }),
  ],
);

export const platillosAlergenos = pgTable(
  'platillos_alergenos',
  {
    platilloId: integer('platillo_id').notNull(),
    alergenoId: integer('alergeno_id').notNull(),
  },
  (table) => [
    index('idx_platillos_alergenos_alergeno_id').using(
      'btree',
      table.alergenoId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.alergenoId],
      foreignColumns: [alergenos.id],
      name: 'platillos_alergenos_alergeno_id_fkey',
    }),
    foreignKey({
      columns: [table.platilloId],
      foreignColumns: [platillos.id],
      name: 'platillos_alergenos_platillo_id_fkey',
    }).onDelete('cascade'),
    primaryKey({
      columns: [table.platilloId, table.alergenoId],
      name: 'platillos_alergenos_pkey',
    }),
  ],
);

export const proveedoresIngredientes = pgTable(
  'proveedores_ingredientes',
  {
    proveedorId: integer('proveedor_id').notNull(),
    ingredienteId: integer('ingrediente_id').notNull(),
    precio: numeric({ precision: 10, scale: 4 }).notNull(),
    unidadId: integer('unidad_id').notNull(),
    tiempoEntrega: integer('tiempo_entrega'),
    esPrincipal: boolean('es_principal').default(false),
    codigoProveedor: varchar('codigo_proveedor', { length: 50 }),
  },
  (table) => [
    index('idx_proveedores_ingredientes_ingrediente_id').using(
      'btree',
      table.ingredienteId.asc().nullsLast(),
    ),
    index('idx_proveedores_ingredientes_unidad_id').using(
      'btree',
      table.unidadId.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.ingredienteId],
      foreignColumns: [ingredientes.id],
      name: 'proveedores_ingredientes_ingrediente_id_fkey',
    }),
    foreignKey({
      columns: [table.proveedorId],
      foreignColumns: [proveedores.id],
      name: 'proveedores_ingredientes_proveedor_id_fkey',
    }),
    foreignKey({
      columns: [table.unidadId],
      foreignColumns: [unidadesMedida.id],
      name: 'proveedores_ingredientes_unidad_id_fkey',
    }),
    primaryKey({
      columns: [table.proveedorId, table.ingredienteId],
      name: 'proveedores_ingredientes_pkey',
    }),
  ],
);
export const vOrdenesDetalle = pgView('v_ordenes_detalle', {
  id: uuid(),
  folio: varchar({ length: 30 }),
  tipo: varchar({ length: 30 }),
  estatus: varchar({ length: 30 }),
  creadoEn: timestamp('creado_en', { withTimezone: true, mode: 'string' }),
  mesa: varchar({ length: 10 }),
  area: varchar({ length: 100 }),
  atendidoPor: text('atendido_por'),
  numComensales: smallint('num_comensales'),
  subtotal: numeric({ precision: 12, scale: 2 }),
  descuentos: numeric({ precision: 12, scale: 2 }),
  impuestos: numeric({ precision: 12, scale: 2 }),
  propina: numeric({ precision: 12, scale: 2 }),
  total: numeric({ precision: 12, scale: 2 }),
}).as(
  sql`SELECT o.id, o.folio, o.tipo, o.estatus, o.creado_en, m.numero AS mesa, a.nombre AS area, (u.name::text || ' '::text) || u.lastname::text AS atendido_por, o.num_comensales, o.subtotal, o.descuentos, o.impuestos, o.propina, o.total FROM ordenes o LEFT JOIN mesas m ON m.id = o.mesa_id LEFT JOIN areas_salon a ON a.id = m.area_id LEFT JOIN users u ON u.id = o.atendido_por`,
);

export const vStockIngredientes = pgView('v_stock_ingredientes', {
  id: integer(),
  nombre: varchar({ length: 150 }),
  stockActual: numeric('stock_actual', { precision: 10, scale: 3 }),
  stockMinimo: numeric('stock_minimo', { precision: 10, scale: 3 }),
  unidad: varchar({ length: 10 }),
  alerta: text(),
}).as(
  sql`SELECT i.id, i.nombre, i.stock_actual, i.stock_minimo, um.abreviatura AS unidad, CASE WHEN i.stock_actual <= 0::numeric THEN 'agotado'::text WHEN i.stock_actual <= i.stock_minimo THEN 'bajo'::text ELSE 'ok'::text END AS alerta FROM ingredientes i JOIN unidades_medida um ON um.id = i.unidad_uso_id WHERE i.activo = true`,
);

export const vVentasPlatillo = pgView('v_ventas_platillo', {
  id: integer(),
  nombre: varchar({ length: 150 }),
  precio: numeric({ precision: 10, scale: 2 }),
  // You can use { mode: "bigint" } if numbers are exceeding js number limitations
  vecesOrdenado: bigint('veces_ordenado', { mode: 'number' }),
  // You can use { mode: "bigint" } if numbers are exceeding js number limitations
  unidadesVendidas: bigint('unidades_vendidas', { mode: 'number' }),
  ingresosTotales: numeric('ingresos_totales'),
}).as(
  sql`SELECT p.id, p.nombre, p.precio, count(oi.id) AS veces_ordenado, sum(oi.cantidad) AS unidades_vendidas, sum(oi.subtotal) AS ingresos_totales FROM platillos p JOIN orden_items oi ON oi.platillo_id = p.id JOIN ordenes o ON o.id = oi.orden_id AND o.estatus::text = 'pagada'::text GROUP BY p.id, p.nombre, p.precio`,
);

export const vVentasPorDia = pgView('v_ventas_por_dia', {
  fecha: date(),
  // You can use { mode: "bigint" } if numbers are exceeding js number limitations
  totalOrdenes: bigint('total_ordenes', { mode: 'number' }),
  totalVentas: numeric('total_ventas'),
  ticketPromedio: numeric('ticket_promedio'),
  totalPropinas: numeric('total_propinas'),
}).as(
  sql`SELECT date(creado_en) AS fecha, count(DISTINCT id) AS total_ordenes, sum(total) AS total_ventas, avg(total) AS ticket_promedio, sum(propina) AS total_propinas FROM ordenes o WHERE estatus::text = 'pagada'::text GROUP BY (date(creado_en)) ORDER BY (date(creado_en)) DESC`,
);

export const vUsuariosPerfil = pgView('v_usuarios_perfil', {
  id: integer(),
  name: varchar({ length: 50 }),
  lastname: varchar({ length: 50 }),
  email: varchar({ length: 100 }),
  phone: varchar({ length: 20 }),
  isActive: boolean('is_active'),
  rol: varchar({ length: 50 }),
  permissions: jsonb(),
  empleadoId: uuid('empleado_id'),
  numeroEmpleado: varchar('numero_empleado', { length: 20 }),
  puesto: varchar({ length: 100 }),
  departamento: varchar({ length: 100 }),
}).as(
  sql`SELECT u.id, u.name, u.lastname, u.email, u.phone, u.is_active, r.name AS rol, r.permissions, e.id AS empleado_id, e.numero_empleado, p.nombre AS puesto, d.nombre AS departamento FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN empleados e ON e.user_id = u.id LEFT JOIN puestos p ON p.id = e.puesto_id LEFT JOIN departamentos d ON d.id = p.departamento_id`,
);

// Existía en la BD sin definición en Drizzle (deriva corregida el 2026-11-04).
export const promociones = pgTable('promociones', {
  id: serial().primaryKey().notNull(),
  titulo: text().notNull(),
  descripcion: text(),
  badge: text(),
  emoji: text(),
  color: text(),
  precioOriginal: numeric('precio_original', { precision: 10, scale: 2 }),
  precioDescuento: numeric('precio_descuento', { precision: 10, scale: 2 }),
  imagenUrl: text('imagen_url'),
  imagenPublicId: text('imagen_public_id'),
  activa: boolean().default(true).notNull(),
  orden: integer().default(0).notNull(),
  fechaInicio: date('fecha_inicio'),
  fechaFin: date('fecha_fin'),
  creadoEn: timestamp('creado_en', {
    withTimezone: true,
    mode: 'string',
  }).defaultNow(),
  actualizadoEn: timestamp('actualizado_en', {
    withTimezone: true,
    mode: 'string',
  }).defaultNow(),
});
