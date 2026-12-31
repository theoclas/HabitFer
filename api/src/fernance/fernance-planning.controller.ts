import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  CurrentUser,
  type AuthUserPayload,
} from '../common/decorators/current-user.decorator';
import {
  CardProfileDto,
  CreateCardPurchaseDto,
  CreateCardStatementDto,
  PreviewCardPurchaseDto,
  RedeferDto,
  UpdateCardPurchaseDto,
  UpdateCardStatementDto,
} from './dto/card.dto';
import { FxScenariosDto, ListFxQuery, UpsertFxRateDto } from './dto/fx.dto';
import {
  BudgetQuery,
  CalendarQuery,
  FortnightsQuery,
  PreviewPlanDto,
  SavePlanDto,
} from './dto/plan.dto';
import {
  ConfirmRecurringDto,
  CreateRecurringDto,
  LinkRecurringDto,
  ListRecurringQuery,
  OccurrenceDto,
  UpdateRecurringDto,
} from './dto/recurring.dto';
import { RestoreRecurringDto } from './dto/responsibilities.dto';
import { FernanceCardsService } from './fernance-cards.service';
import { FernanceFxService } from './fernance-fx.service';
import { FernancePlanningService } from './fernance-planning.service';
import { FernancePlansService } from './fernance-plans.service';
import { FernanceRecurringService } from './fernance-recurring.service';

/** Las vistas previas se piden mientras se escribe: más pedidos por minuto (son POST, el service worker no las guarda). */
const PREVIEW_LIMIT = { default: { limit: 300, ttl: 60000 } };

/** Tarjetas de crédito: datos, extractos, compras a cuotas y rediferidos. */
@Controller('fernance/cards')
@UseGuards(JwtAuthGuard)
export class FernanceCardsController {
  constructor(private cards: FernanceCardsService) {}

  @Get()
  list(@CurrentUser() user: AuthUserPayload) {
    return this.cards.list(user.userId);
  }

  /** Las cuotas que tendría una compra. No guarda. (Antes de `:accountId`.) */
  @Post('purchases/preview')
  @Throttle(PREVIEW_LIMIT)
  previewPurchase(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: PreviewCardPurchaseDto,
  ) {
    return this.cards.previewPurchase(user.userId, dto);
  }

  @Patch('purchases/:id')
  updatePurchase(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateCardPurchaseDto,
  ) {
    return this.cards.updatePurchase(user.userId, id, dto);
  }

  /** Deja de seguirla en el detalle (la plata ya gastada sigue en el saldo). */
  @Post('purchases/:id/cancel')
  cancelPurchase(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
  ) {
    return this.cards.cancelPurchase(user.userId, id);
  }

  @Delete('purchases/:id')
  removePurchase(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
  ) {
    return this.cards.removePurchase(user.userId, id);
  }

  @Patch('statements/:id')
  updateStatement(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateCardStatementDto,
  ) {
    return this.cards.updateStatement(user.userId, id, dto);
  }

  @Delete('statements/:id')
  removeStatement(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
  ) {
    return this.cards.removeStatement(user.userId, id);
  }

  @Get(':accountId')
  getOne(
    @CurrentUser() user: AuthUserPayload,
    @Param('accountId') accountId: string,
  ) {
    return this.cards.getOne(user.userId, accountId);
  }

  @Put(':accountId/profile')
  saveProfile(
    @CurrentUser() user: AuthUserPayload,
    @Param('accountId') accountId: string,
    @Body() dto: CardProfileDto,
  ) {
    return this.cards.saveProfile(user.userId, accountId, dto);
  }

  @Post(':accountId/statements')
  createStatement(
    @CurrentUser() user: AuthUserPayload,
    @Param('accountId') accountId: string,
    @Body() dto: CreateCardStatementDto,
  ) {
    return this.cards.createStatement(user.userId, accountId, dto);
  }

  @Post(':accountId/purchases')
  createPurchase(
    @CurrentUser() user: AuthUserPayload,
    @Param('accountId') accountId: string,
    @Body() dto: CreateCardPurchaseDto,
  ) {
    return this.cards.createPurchase(user.userId, accountId, dto);
  }

  /** Antes y después de rediferir. No guarda. */
  @Post(':accountId/redefer/preview')
  @Throttle(PREVIEW_LIMIT)
  previewRedefer(
    @CurrentUser() user: AuthUserPayload,
    @Param('accountId') accountId: string,
    @Body() dto: RedeferDto,
  ) {
    return this.cards.previewRedefer(user.userId, accountId, dto);
  }

  @Post(':accountId/redefer')
  applyRedefer(
    @CurrentUser() user: AuthUserPayload,
    @Param('accountId') accountId: string,
    @Body() dto: RedeferDto,
  ) {
    return this.cards.applyRedefer(user.userId, accountId, dto);
  }
}

/** Tasas de cambio: las tuyas, la TRM (si la traes) y las de presupuesto. */
@Controller('fernance/fx')
@UseGuards(JwtAuthGuard)
export class FernanceFxController {
  constructor(private fx: FernanceFxService) {}

  @Get('rates')
  list(@CurrentUser() user: AuthUserPayload, @Query() q: ListFxQuery) {
    return this.fx.list(user.userId, q.currency);
  }

  /** Guarda la tasa de un día (si ya había una de ese día y tipo, la cambia). */
  @Post('rates')
  upsert(@CurrentUser() user: AuthUserPayload, @Body() dto: UpsertFxRateDto) {
    return this.fx.upsert(user.userId, dto);
  }

  @Delete('rates/:id')
  remove(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.fx.remove(user.userId, id);
  }

  /** Trae la TRM oficial (solo se descarga; no se envía nada tuyo). */
  @Post('trm')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  trm(@CurrentUser() user: AuthUserPayload) {
    return this.fx.fetchTrm(user.userId);
  }

  @Post('scenarios')
  @Throttle(PREVIEW_LIMIT)
  scenarios(@CurrentUser() user: AuthUserPayload, @Body() dto: FxScenariosDto) {
    return this.fx.scenarios(user.userId, dto);
  }
}

/** Lo que se repite (quincena, arriendo, prima, ahorro): proyecta hasta que confirmas cada vez. */
@Controller('fernance/recurring')
@UseGuards(JwtAuthGuard)
export class FernanceRecurringController {
  constructor(private recurring: FernanceRecurringService) {}

  @Get()
  list(@CurrentUser() user: AuthUserPayload, @Query() q: ListRecurringQuery) {
    return this.recurring.list(user.userId, q.book, q.archivados === '1');
  }

  @Post()
  create(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: CreateRecurringDto,
  ) {
    return this.recurring.create(user.userId, dto);
  }

  @Get(':id')
  getOne(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.recurring.getOne(user.userId, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateRecurringDto,
  ) {
    return this.recurring.update(user.userId, id, dto);
  }

  /** Pausar (ya no proyecta; lo confirmado se queda). */
  @Delete(':id')
  archive(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.recurring.archive(user.userId, id);
  }

  /** Reanudar. Con `skipPaused`, lo que tocaba mientras estuvo pausado queda saltado (no sale como pendiente). */
  @Post(':id/restore')
  restore(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: RestoreRecurringDto,
  ) {
    return this.recurring.restore(user.userId, id, dto);
  }

  /** Confirma una vez: crea el movimiento real (una sola vez por fecha). */
  @Post(':id/confirm')
  confirm(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: ConfirmRecurringDto,
  ) {
    return this.recurring.confirm(user.userId, id, dto);
  }

  /** Los movimientos ya anotados que pueden ser el pago de esa vez. */
  @Get(':id/matches')
  matches(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Query() q: OccurrenceDto,
  ) {
    return this.recurring.matches(user.userId, id, q.dueDate);
  }

  /** Marca esa vez con un movimiento que ya estaba anotado (no crea otro). */
  @Post(':id/link')
  link(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: LinkRecurringDto,
  ) {
    return this.recurring.link(user.userId, id, dto);
  }

  @Post(':id/skip')
  skip(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: OccurrenceDto,
  ) {
    return this.recurring.skip(user.userId, id, dto);
  }

  /** Deshace la confirmación (borra el movimiento que ella creó) o el «saltar». */
  @Post(':id/unconfirm')
  unconfirm(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: OccurrenceDto,
  ) {
    return this.recurring.unconfirm(user.userId, id, dto);
  }
}

/** Planes de pago de créditos y tarjetas (solo proyecciones). */
@Controller('fernance/plans')
@UseGuards(JwtAuthGuard)
export class FernancePlansController {
  constructor(private plans: FernancePlansService) {}

  @Get()
  overview(@CurrentUser() user: AuthUserPayload) {
    return this.plans.overview(user.userId);
  }

  /** Antes y después de un plan. No guarda. */
  @Post('preview')
  @Throttle(PREVIEW_LIMIT)
  preview(@CurrentUser() user: AuthUserPayload, @Body() dto: PreviewPlanDto) {
    return this.plans.preview(user.userId, dto);
  }

  @Put('credit/:creditId')
  saveCredit(
    @CurrentUser() user: AuthUserPayload,
    @Param('creditId') creditId: string,
    @Body() dto: SavePlanDto,
  ) {
    return this.plans.save(user.userId, { creditId }, dto);
  }

  @Put('card/:accountId')
  saveCard(
    @CurrentUser() user: AuthUserPayload,
    @Param('accountId') accountId: string,
    @Body() dto: SavePlanDto,
  ) {
    return this.plans.save(user.userId, { cardAccountId: accountId }, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.plans.remove(user.userId, id);
  }
}

/** El presupuesto del mes y el calendario de la plata. */
@Controller('fernance')
@UseGuards(JwtAuthGuard)
export class FernancePlanningController {
  constructor(private planning: FernancePlanningService) {}

  @Get('budget')
  budget(@CurrentUser() user: AuthUserPayload, @Query() q: BudgetQuery) {
    return this.planning.budget(user.userId, q.month, q.book);
  }

  @Get('calendar')
  calendar(@CurrentUser() user: AuthUserPayload, @Query() q: CalendarQuery) {
    return this.planning.calendar(user.userId, q);
  }

  /** El mes por quincenas, como una hoja: cuánto entra, qué se paga y cuánto queda. */
  @Get('fortnights')
  fortnights(
    @CurrentUser() user: AuthUserPayload,
    @Query() q: FortnightsQuery,
  ) {
    return this.planning.fortnights(user.userId, q);
  }
}
