
import { BusinessError, isRecord, positiveInteger } from '../domain/business-error';
import { AssignmentStatus, type Unit } from '../domain/entities';
import { catalogs, equipment, tickets, units, withTransaction } from '../infrastructure/database/repositories';
import { getTicket, updateAssignmentStatus } from './ticket-lifecycle';

export async function registerUnits(
  input: unknown,
  ticketId: unknown,
  reducePlannedCount = false,
  expectedUnitCount?: unknown,
): Promise<Unit[]> {

  if (!Array.isArray(input) || !input.length)
    throw new BusinessError(400, 'No se enviaron unidades');

  return withTransaction(async (transaction) => {

    const ticket = await getTicket(ticketId, transaction, ['waiting']);

    if (
      reducePlannedCount &&
      positiveInteger(expectedUnitCount, 'Cantidad prevista original') !== ticket.unitCount
    )
      throw new BusinessError(
        409,
        'La cantidad del ticket cambió. Recarga la pantalla antes de continuar'
      );

    if (
      input.length !== ticket.unitCount &&
      !(
        reducePlannedCount &&
        ticket.unitCount !== null &&
        input.length < ticket.unitCount
      )
    )
      throw new BusinessError(
        400,
        'La cantidad de unidades debe coincidir con el ticket'
      );

    if (await units.count(ticket.id, transaction))
      throw new BusinessError(
        409,
        'El ticket ya tiene unidades registradas'
      );

    const saved: Unit[] = [];

    // Conjuntos para detectar placas y VIN duplicados.
    const registeredPlates = new Set<string>();
    const registeredVins = new Set<string>();

    // Expresiones regulares para validar placa y VIN.
    const plateRegex = /^[A-Z]{3}[0-9]{4}$/;
    const vinRegex = /^[A-HJ-NPR-Z0-9]{17}$/;

    for (const value of input) {

      if (!isRecord(value))
        throw new BusinessError(400, 'Datos de unidad inválidos');

      if (positiveInteger(value.ticketId, 'Ticket') !== ticket.id)
        throw new BusinessError(
          400,
          'Todas las unidades deben pertenecer al mismo ticket'
        );

      const modelId = positiveInteger(
        value.modelId,
        'Modelo de unidad'
      );

      if (!(await catalogs.findUnitModel(modelId, transaction)))
        throw new BusinessError(
          400,
          'Modelo de unidad no encontrado'
        );

      // Validar que la placa y el VIN sean obligatorios.
      if (
        typeof value.licensePlate !== 'string' ||
        !value.licensePlate.trim() ||
        typeof value.vin !== 'string' ||
        !value.vin.trim()
      ) {
        throw new BusinessError(
          400,
          'Placa y VIN son obligatorios'
        );
      }

      // Normalizar los datos a mayúsculas.
      const licensePlate = value.licensePlate.trim()
        .replace(/[a-z]/g, letter => letter.toUpperCase());

      const vin = value.vin.trim()
        .replace(/[a-z]/g, letter => letter.toUpperCase());

      // Validar formato de placa: 3 letras y 4 números.
      if (!plateRegex.test(licensePlate)) {
        throw new BusinessError(
          400,
          'La placa debe contener exactamente 3 letras y 4 números. Ejemplo: ABC1234'
        );
      }

      // Validar formato de VIN: 17 caracteres alfanuméricos.
      // No se permiten las letras I, O, Q ni Ñ.
      if (!vinRegex.test(vin)) {
        throw new BusinessError(
          400,
          'El VIN debe contener exactamente 17 caracteres alfanuméricos, sin I, O, Q ni Ñ'
        );
      }

      // Evitar placas duplicadas dentro del mismo ticket.
      if (registeredPlates.has(licensePlate)) {
        throw new BusinessError(
          400,
          `La placa ${licensePlate} está repetida dentro del ticket`
        );
      }

      // Evitar VIN duplicados dentro del mismo ticket.
      if (registeredVins.has(vin)) {
        throw new BusinessError(
          400,
          `El VIN ${vin} está repetido dentro del ticket`
        );
      }

      // Registrar los identificadores para detectar duplicados.
      registeredPlates.add(licensePlate);
      registeredVins.add(vin);

      // Guardar la unidad con los datos previamente validados.
      saved.push(
        await units.create(
          {
            modelId,
            ticketId: ticket.id,
            equipmentId: null,
            licensePlate,
            vin,
          },
          transaction,
        ),
      );
    }

    await tickets.update(
      ticket.id,
      {
        status: 'in_progress',
        assignmentStatus: 0,
        unitCount: input.length,
      },
      transaction,
    );

    return saved;
  });
}

export const getUnitsByTicket = (ticketId: unknown) =>
  units.listDetails(positiveInteger(ticketId, 'Ticket'));

// Bloquear el ticket antes de modificar su unidad o equipo,
// al igual que en las operaciones de asignación y finalización.
export async function removeUnit(ticketId: unknown, unitId: unknown) {

  return withTransaction(async transaction => {

    const ticket = await getTicket(
      ticketId,
      transaction,
      ['in_progress']
    );

    const id = positiveInteger(unitId, 'Unidad');

    const unit = await units.findById(id, transaction, true);

    if (!unit)
      throw new BusinessError(404, 'Unidad no encontrada');

    if (unit.ticketId !== ticket.id)
      throw new BusinessError(
        400,
        'La unidad no pertenece al ticket'
      );

    const planned = positiveInteger(
      ticket.unitCount,
      'Cantidad de unidades'
    );

    if (unit.equipmentId !== null) {

      const device = await equipment.findById(
        unit.equipmentId,
        transaction
      );

      if (!device)
        throw new BusinessError(
          409,
          'No se encontró el equipo de la unidad'
        );

      await units.setEquipment(unit.id, null, transaction);

      await equipment.setStatus(
        device.id,
        'pending_assignment',
        transaction
      );
    }

    await units.remove(unit.id, transaction);

    const remaining = await units.count(ticket.id, transaction);

    if (!remaining) {

      await tickets.update(
        ticket.id,
        {
          status: 'waiting',
          unitCount: 1,
          assignmentStatus: AssignmentStatus.Pending,
        },
        transaction,
      );

      return {
        success: true,
        message: 'El ticket volvió a En espera. Queda una unidad prevista por registrar.',
        unitCount: 1,
        assignmentStatus: AssignmentStatus.Pending,
        registrationPending: true,
      };
    }

    const unitCount = Math.max(remaining, planned - 1);

    await tickets.update(
      ticket.id,
      { unitCount },
      transaction
    );

    const summary = await updateAssignmentStatus(
      { ...ticket, unitCount },
      transaction
    );

    return {
      success: true,
      message: 'Unidad retirada del ticket. La cantidad prevista y el avance se actualizaron.',
      unitCount,
      assignmentStatus: summary.status,
      registrationPending: false,
    };
  });
}
