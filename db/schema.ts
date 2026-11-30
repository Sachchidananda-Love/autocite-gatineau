import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';
export const appointments = sqliteTable('appointments', {
  id: text('id').primaryKey(), userId: text('user_id').notNull(),
  services: text('services').notNull(), vehicle: text('vehicle').notNull(),
  date: text('date').notNull(), time: text('time').notNull(), duration: integer('duration').notNull(),
  name: text('name').notNull(), email: text('email').notNull(), phone: text('phone').notNull(),
  notes: text('notes').notNull().default(''), visit: text('visit').notNull().default('dropoff'),
  status: text('status').notNull().default('pending'),
  createdAt: text('created_at').notNull(), updatedAt: text('updated_at').notNull(),
}, t => [index('appointments_user').on(t.userId)]);
export const vehicles = sqliteTable('vehicles', {
  id: text('id').primaryKey(), userId: text('user_id').notNull(),
  make: text('make').notNull(), model: text('model').notNull(), year: integer('year').notNull(),
  mileage: integer('mileage').notNull().default(0),
}, t => [index('vehicles_user').on(t.userId)]);
export const reservedSlots = sqliteTable('reserved_slots', {
  slot: text('slot').primaryKey(), appointmentId: text('appointment_id').notNull().references(() => appointments.id),
});
