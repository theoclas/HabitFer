import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { localTodayKey } from '../common/date.utils';
import {
  CurrentUser,
  type AuthUserPayload,
} from '../common/decorators/current-user.decorator';
import {
  AddCardCurrencyDto,
  CreateFinanceAccountDto,
  ListAccountsQuery,
  ReconcileAccountDto,
  SetDefaultAccountDto,
  UpdateFinanceAccountDto,
} from './dto/account.dto';
import {
  CreateCategoryDto,
  ListCategoriesQuery,
  UpdateCategoryDto,
} from './dto/category.dto';
import {
  CreateCreditDto,
  ListCreditsQuery,
  PayInstallmentDto,
  ReplanCreditDto,
  SimplePlanPreviewDto,
  SummaryQuery,
  UpdateCreditDto,
  UpdateInstallmentDto,
  ConvertToOpenDto,
  CreateOpenCreditDto,
  UpdateOwedDto,
} from './dto/credit.dto';
import {
  CompleteFinancialDto,
  CreateFinancialCreditDto,
  EngineRatesDto,
  EngineScheduleDto,
  LoanTermsDto,
  SimulateExtraDto,
} from './dto/credit-finance.dto';
import {
  CreateIncomeDto,
  ListIncomesQuery,
  UpdateIncomeDto,
} from './dto/income.dto';
import {
  CreateKeywordDto,
  CreateShortcutDto,
  ParseTextDto,
  UpdateShortcutDto,
} from './dto/quick.dto';
import {
  BulkTransactionsDto,
  CreateTransactionDto,
  ListMovementsQuery,
  UpdateTransactionDto,
} from './dto/transaction.dto';
import {
  ReconcilePreviewDto,
  SaveReconciliationDto,
  UndoAdjustmentDto,
} from './dto/credit-reconcile.dto';
import { FernanceAccountsService } from './fernance-accounts.service';
import { FernanceCategoriesService } from './fernance-categories.service';
import {
  CreateCreditPaymentDto,
  CreditPaymentPreviewDto,
  ReverseCreditPaymentDto,
  UpdateCreditPaymentDto,
} from './dto/credit-payment.dto';
import { FernanceCreditFinanceService } from './fernance-credit-finance.service';
import { FernanceCreditPaymentsService } from './fernance-credit-payments.service';
import { FernanceCreditsService } from './fernance-credits.service';
import { FernanceOpenCreditsService } from './fernance-open-credits.service';
import { FernanceIncomesService } from './fernance-incomes.service';
import { FernanceReconcileService } from './fernance-reconcile.service';
import { FernanceQuickService } from './fernance-quick.service';
import { FernanceSummaryService } from './fernance-summary.service';
import { FernanceTransactionsService } from './fernance-transactions.service';
import { FinanceExportService } from './finance-export.service';
import { FernanceXlsxService, type XlsxFile } from './fernance-xlsx.service';
import { XLSX_MIME } from '../common/xlsx';
import { ProjectionQuery } from './dto/forecast.dto';
import { CommitmentQuery } from './dto/plan.dto';

/** Armar un Excel lee bastante: unos pocos por minuto. */
const XLSX_LIMIT = { default: { limit: 20, ttl: 60000 } };
import { FernancePlansService } from './fernance-plans.service';

@Controller('fernance/accounts')
@UseGuards(JwtAuthGuard)
export class FernanceAccountsController {
  constructor(private accounts: FernanceAccountsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUserPayload,
    @Query() query: ListAccountsQuery,
  ) {
    return this.accounts.list(user.userId, query.archivadas === '1');
  }

  @Post()
  create(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: CreateFinanceAccountDto,
  ) {
    return this.accounts.create(user.userId, dto);
  }

  /** Con qué cuenta abre FerFinance (null = con todas). */
  @Put('default')
  setDefault(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: SetDefaultAccountDto,
  ) {
    return this.accounts.setDefault(user.userId, dto.accountId);
  }

  @Get(':id')
  getOne(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.accounts.getOne(user.userId, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateFinanceAccountDto,
  ) {
    return this.accounts.update(user.userId, id, dto);
  }

  /** Manda la cuenta a la papelera (se puede restaurar). */
  @Delete(':id')
  archive(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.accounts.archive(user.userId, id);
  }

  @Post(':id/restore')
  restore(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.accounts.restore(user.userId, id);
  }

  /** Una tarjeta que también se usa en otra moneda: le agrega ese saldo, con el mismo cupo. */
  @Post(':id/currencies')
  addCurrency(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: AddCardCurrencyDto,
  ) {
    return this.accounts.addCurrency(user.userId, id, dto);
  }

  /** Cuadrar con el banco: crea el ajuste que falte y marca «revisado hasta aquí». */
  @Post(':id/reconcile')
  reconcile(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: ReconcileAccountDto,
  ) {
    return this.accounts.reconcile(user.userId, id, dto);
  }

  /** Los cambios del saldo inicial, con lo que le hicieron al saldo. */
  @Get(':id/opening-changes')
  openingChanges(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
  ) {
    return this.accounts.openingChanges(user.userId, id);
  }

  /** Borra para siempre una cuenta archivada, con sus movimientos. */
  @Delete(':id/permanent')
  purge(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.accounts.purge(user.userId, id);
  }
}

@Controller('fernance/incomes')
@UseGuards(JwtAuthGuard)
export class FernanceIncomesController {
  constructor(private incomes: FernanceIncomesService) {}

  @Get()
  list(@CurrentUser() user: AuthUserPayload, @Query() query: ListIncomesQuery) {
    return this.incomes.list(
      user.userId,
      query.accountId,
      query.from,
      query.to,
    );
  }

  @Post()
  create(@CurrentUser() user: AuthUserPayload, @Body() dto: CreateIncomeDto) {
    return this.incomes.create(user.userId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateIncomeDto,
  ) {
    return this.incomes.update(user.userId, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.incomes.remove(user.userId, id);
  }
}

/** La misma validación global, para los cuerpos que pueden tener dos formas. */
const BODY_PIPE = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

async function validateBody<T>(cls: new () => T, body: unknown): Promise<T> {
  return (await BODY_PIPE.transform(body, {
    type: 'body',
    metatype: cls,
  })) as T;
}

const ENGINE_LIMIT = { default: { limit: 300, ttl: 60000 } };

@Controller('fernance/credits')
@UseGuards(JwtAuthGuard)
export class FernanceCreditsController {
  constructor(
    private credits: FernanceCreditsService,
    private finance: FernanceCreditFinanceService,
    private payments: FernanceCreditPaymentsService,
    private plans: FernancePlansService,
    private reconciles: FernanceReconcileService,
    private open: FernanceOpenCreditsService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUserPayload, @Query() query: ListCreditsQuery) {
    return this.credits.list(
      user.userId,
      query.accountId,
      query.status,
      query.book,
    );
  }

  /**
   * El compromiso de un mes con tus deudas: mínimo, planeado, adicional, faltante, abonos únicos, ya pagado y lo que
   * falta, por deuda y en total, con las cuotas y los pagos de donde sale cada valor. (Antes de `:id`.)
   */
  @Get('commitment')
  commitment(
    @CurrentUser() user: AuthUserPayload,
    @Query() query: CommitmentQuery,
  ) {
    return this.plans.commitment(
      user.userId,
      query.month ?? localTodayKey().slice(0, 7),
    );
  }

  /** Indicadores de todos los créditos y «Tu camino hacia una vida sin deudas». (Antes de `:id`.) */
  @Get('overview')
  async overview(@CurrentUser() user: AuthUserPayload) {
    // Con las tarjetas y los planes (fase 3); si la proyección falla, como antes.
    const path = await this.plans.pathInputs(user.userId);
    return this.finance.overview(user.userId, path ?? undefined);
  }

  @Get(':id')
  getOne(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.credits.getOne(user.userId, id);
  }

  /**
   * Crear: el cuerpo de siempre (cuotas sin tasa, modo SIMPLE), `mode: 'FINANCIAL'` con tasa y condiciones, u
   * `mode: 'OPEN'` sin fecha fija. Cada forma se valida con sus propias reglas.
   */
  @Post()
  async create(@CurrentUser() user: AuthUserPayload, @Body() body: unknown) {
    const raw =
      typeof body === 'object' && body !== null && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {};
    if (raw.mode === 'FINANCIAL')
      return this.finance.createFinancial(
        user.userId,
        await validateBody(CreateFinancialCreditDto, raw),
      );
    if (raw.mode === 'OPEN')
      return this.open.create(
        user.userId,
        await validateBody(CreateOpenCreditDto, raw),
      );
    const { mode: _mode, ...simple } = raw;
    void _mode;
    return this.credits.create(
      user.userId,
      await validateBody(CreateCreditDto, simple),
    );
  }

  /** Cuántas cuotas salen de un total y una cuota, y cuándo termina. No guarda. */
  @Post('simple/preview')
  @Throttle(ENGINE_LIMIT)
  previewSimple(@Body() dto: SimplePlanPreviewDto) {
    return this.credits.previewSimple(dto);
  }

  /** Cómo quedarían las cuotas que faltan al rehacerlas. No guarda. */
  @Post('plan/preview')
  @Throttle(ENGINE_LIMIT)
  previewReplan(@Body() dto: ReplanCreditDto) {
    return this.credits.previewReplan(dto);
  }

  /** Un crédito en otra moneda, en pesos: su tasa, la de cada pago y la diferencia en cambio aparte. */
  @Get(':id/fx')
  creditFx(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.finance.creditFx(user.userId, id);
  }

  /** Deshacer el paso a otra moneda: vuelve el crédito de antes (solo si el nuevo no tiene pagos). */
  @Post(':id/undo-currency')
  undoCurrency(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.credits.undoReplacement(user.userId, id);
  }

  /** Quitarle las cuotas a un crédito sin intereses: queda sin fecha fija y sus pagos no se tocan. */
  @Post(':id/open')
  convertToOpen(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: ConvertToOpenDto,
  ) {
    return this.open.convert(user.userId, id, dto);
  }

  /** Volver a ponerle sus cuotas (solo si no tiene abonos nuevos). */
  @Post(':id/undo-open')
  undoOpen(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.open.undo(user.userId, id);
  }

  /** Sin fecha fija: corregir lo que se debe hoy. 409 si cambió desde que se vio. */
  @Put(':id/owed')
  updateOwed(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateOwedDto,
  ) {
    return this.open.updateOwed(user.userId, id, dto);
  }

  /** Las 6 gráficas del crédito (calculadas aquí, nunca en la pantalla). */
  @Get(':id/charts')
  charts(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.finance.creditCharts(user.userId, id);
  }

  /** La tabla de amortización: el contrato, lo pagado y tu plan. */
  @Get(':id/schedule')
  schedule(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.finance.creditSchedule(user.userId, id);
  }

  /** Antes y después de completar la información financiera (o de cambiar las condiciones). No guarda. */
  @Post(':id/financial/preview')
  @Throttle(ENGINE_LIMIT)
  previewFinancial(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: CompleteFinancialDto,
  ) {
    return this.finance.preview(user.userId, id, dto);
  }

  /** Aplica la información financiera. 409 si las condiciones cambiaron desde que las viste. */
  @Put(':id/financial')
  applyFinancial(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: CompleteFinancialDto,
  ) {
    return this.finance.apply(user.userId, id, dto);
  }

  /** ¿Qué pasa si abonas? Reducir plazo, reducir cuota o cancelar. No guarda. */
  @Post(':id/simulate/extra-payment')
  @Throttle(ENGINE_LIMIT)
  simulateExtra(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: SimulateExtraDto,
  ) {
    return this.finance.simulateExtra(user.userId, id, dto);
  }

  /** Cómo se repartiría un pago (cuota, abono o cancelar) y qué le pasa a la tabla. No guarda. */
  @Post(':id/payments/preview')
  @Throttle(ENGINE_LIMIT)
  previewPayment(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: CreditPaymentPreviewDto,
  ) {
    return this.payments.preview(user.userId, id, dto);
  }

  /** Registra un pago. El mismo pago enviado dos veces (misma clave) se guarda una sola vez. */
  @Post(':id/payments')
  createPayment(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: CreateCreditPaymentDto,
  ) {
    return this.payments.create(user.userId, id, dto);
  }

  /** Los pagos del crédito (también los reversados) y las cuotas pagadas a la manera de antes. */
  @Get(':id/payments')
  listPayments(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.payments.list(user.userId, id);
  }

  /** «Conciliar con el banco»: compara con el extracto y, si se pide, muestra cómo quedaría corregido. No guarda. */
  @Post(':id/reconcile/preview')
  @Throttle(ENGINE_LIMIT)
  previewReconcile(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: ReconcilePreviewDto,
  ) {
    return this.reconciles.preview(user.userId, id, dto);
  }

  /** Guarda la comparación en el historial y, solo con `apply`, aplica la corrección que se vio. */
  @Post(':id/reconciliations')
  saveReconciliation(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: SaveReconciliationDto,
  ) {
    return this.reconciles.save(user.userId, id, dto);
  }

  /** El historial de conciliaciones y correcciones del crédito. */
  @Get(':id/reconciliations')
  listReconciliations(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
  ) {
    return this.reconciles.list(user.userId, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateCreditDto,
  ) {
    return this.credits.update(user.userId, id, dto);
  }

  /** Rehace las cuotas que faltan (las pagadas no se tocan). */
  @Put(':id/plan')
  replan(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: ReplanCreditDto,
  ) {
    return this.credits.replan(user.userId, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.credits.remove(user.userId, id);
  }
}

/** El motor financiero sin guardar nada: equivalencias de tasas, lo que falta y la tabla. */
@Controller('fernance/engine')
@UseGuards(JwtAuthGuard)
export class FernanceEngineController {
  constructor(private finance: FernanceCreditFinanceService) {}

  @Post('rates')
  @Throttle(ENGINE_LIMIT)
  rates(@Body() dto: EngineRatesDto) {
    return this.finance.rates(dto);
  }

  @Post('solve')
  @Throttle(ENGINE_LIMIT)
  solve(@Body() dto: LoanTermsDto) {
    return this.finance.solve(dto);
  }

  @Post('schedule')
  @Throttle(ENGINE_LIMIT)
  schedule(@Body() dto: EngineScheduleDto) {
    return this.finance.schedule(dto);
  }
}

/** Una corrección aplicada con un extracto del banco: deshacerla. */
@Controller('fernance/credit-adjustments')
@UseGuards(JwtAuthGuard)
export class FernanceCreditAdjustmentsController {
  constructor(private reconciles: FernanceReconcileService) {}

  @Post(':id/undo')
  undo(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: UndoAdjustmentDto,
  ) {
    return this.reconciles.undo(user.userId, id, dto);
  }
}

/** Un pago de un crédito: corregir la cuenta, la nota o el día, y reversarlo. */
@Controller('fernance/credit-payments')
@UseGuards(JwtAuthGuard)
export class FernanceCreditPaymentsController {
  constructor(private payments: FernanceCreditPaymentsService) {}

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateCreditPaymentDto,
  ) {
    return this.payments.update(user.userId, id, dto);
  }

  @Post(':id/reverse')
  reverse(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: ReverseCreditPaymentDto,
  ) {
    return this.payments.reverse(user.userId, id, dto);
  }
}

@Controller('fernance/installments')
@UseGuards(JwtAuthGuard)
export class FernanceInstallmentsController {
  constructor(private credits: FernanceCreditsService) {}

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateInstallmentDto,
  ) {
    return this.credits.updateInstallment(user.userId, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.credits.removeInstallment(user.userId, id);
  }

  /** Marca pagada con el día, el valor y la cuenta reales (o cambia los datos de un pago). */
  @Patch(':id/pay')
  pay(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: PayInstallmentDto,
  ) {
    return this.credits.payInstallment(user.userId, id, dto);
  }

  @Patch(':id/unpay')
  unpay(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.credits.unpayInstallment(user.userId, id);
  }
}

@Controller('fernance/summary')
@UseGuards(JwtAuthGuard)
export class FernanceSummaryController {
  constructor(private summary: FernanceSummaryService) {}

  @Get()
  get(@CurrentUser() user: AuthUserPayload, @Query() query: SummaryQuery) {
    return this.summary.getSummary(
      user.userId,
      query.accountId,
      query.from,
      query.to,
      query.book,
    );
  }
}

@Controller('fernance/transactions')
@UseGuards(JwtAuthGuard)
export class FernanceTransactionsController {
  constructor(private transactions: FernanceTransactionsService) {}

  @Post()
  create(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: CreateTransactionDto,
  ) {
    return this.transactions.create(user.userId, dto);
  }

  /** Cambiar la categoría, la cuenta o la fecha de varios (o borrarlos). */
  @Post('bulk')
  bulk(@CurrentUser() user: AuthUserPayload, @Body() dto: BulkTransactionsDto) {
    return this.transactions.bulk(user.userId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateTransactionDto,
  ) {
    return this.transactions.update(user.userId, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.transactions.remove(user.userId, id);
  }
}

@Controller('fernance/movements')
@UseGuards(JwtAuthGuard)
export class FernanceMovementsController {
  constructor(private transactions: FernanceTransactionsService) {}

  /** Movimientos y cuotas pagadas, con búsqueda, filtros y los totales de lo filtrado. */
  @Get()
  list(
    @CurrentUser() user: AuthUserPayload,
    @Query() query: ListMovementsQuery,
  ) {
    return this.transactions.movements(user.userId, query);
  }
}

@Controller('fernance/categories')
@UseGuards(JwtAuthGuard)
export class FernanceCategoriesController {
  constructor(private categories: FernanceCategoriesService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUserPayload,
    @Query() query: ListCategoriesQuery,
  ) {
    return this.categories.list(user.userId, query.archivadas === '1');
  }

  @Post()
  create(@CurrentUser() user: AuthUserPayload, @Body() dto: CreateCategoryDto) {
    return this.categories.create(user.userId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.categories.update(user.userId, id, dto);
  }

  /** Archivar: deja de salir para elegir; los movimientos la conservan. */
  @Delete(':id')
  archive(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.categories.archive(user.userId, id);
  }

  @Post(':id/restore')
  restore(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.categories.restore(user.userId, id);
  }
}

@Controller('fernance')
@UseGuards(JwtAuthGuard)
export class FernanceQuickController {
  constructor(private quick: FernanceQuickService) {}

  /** «Escribe como hablas»: entiende la frase sin anotar nada. Se llama mientras se escribe. */
  @Post('parse')
  @Throttle({ default: { limit: 300, ttl: 60000 } })
  parse(@CurrentUser() user: AuthUserPayload, @Body() dto: ParseTextDto) {
    return this.quick.parse(user.userId, dto.text);
  }

  /** «Lo de siempre»: lo guardado y lo que se repite. */
  @Get('quick')
  quickEntries(@CurrentUser() user: AuthUserPayload) {
    return this.quick.quick(user.userId);
  }

  @Get('keywords')
  keywords(@CurrentUser() user: AuthUserPayload) {
    return this.quick.keywords(user.userId);
  }

  @Post('keywords')
  addKeyword(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: CreateKeywordDto,
  ) {
    return this.quick.addKeyword(user.userId, dto);
  }

  @Delete('keywords/:id')
  removeKeyword(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.quick.removeKeyword(user.userId, id);
  }

  @Get('shortcuts')
  shortcuts(@CurrentUser() user: AuthUserPayload) {
    return this.quick.shortcuts(user.userId);
  }

  @Post('shortcuts')
  addShortcut(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: CreateShortcutDto,
  ) {
    return this.quick.addShortcut(user.userId, dto);
  }

  @Patch('shortcuts/:id')
  updateShortcut(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateShortcutDto,
  ) {
    return this.quick.updateShortcut(user.userId, id, dto);
  }

  @Delete('shortcuts/:id')
  removeShortcut(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
  ) {
    return this.quick.removeShortcut(user.userId, id);
  }
}

@Controller('fernance/export')
@UseGuards(JwtAuthGuard)
export class FernanceExportController {
  constructor(
    private exporter: FinanceExportService,
    private xlsx: FernanceXlsxService,
  ) {}

  private sendXlsx(res: Response, file: XlsxFile) {
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(file.buffer);
  }

  /** Un crédito en Excel: resumen, tabla de amortización, cuotas y pagos. */
  @Get('xlsx/credit/:id')
  @Throttle(XLSX_LIMIT)
  async creditXlsx(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.sendXlsx(res, await this.xlsx.credit(user.userId, id));
  }

  @Get('xlsx/credits')
  @Throttle(XLSX_LIMIT)
  async creditsXlsx(
    @CurrentUser() user: AuthUserPayload,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.sendXlsx(res, await this.xlsx.creditsList(user.userId));
  }

  /** Los movimientos con los filtros de la pantalla. */
  @Get('xlsx/movements')
  @Throttle(XLSX_LIMIT)
  async movementsXlsx(
    @CurrentUser() user: AuthUserPayload,
    @Query() q: ListMovementsQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.sendXlsx(res, await this.xlsx.movements(user.userId, q));
  }

  /** La proyección con los filtros de la pantalla (todo estimado). */
  @Get('xlsx/projection')
  @Throttle(XLSX_LIMIT)
  async projectionXlsx(
    @CurrentUser() user: AuthUserPayload,
    @Query() q: ProjectionQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.sendXlsx(res, await this.xlsx.projection(user.userId, q));
  }

  /** Respaldo de FerFinance en JSON (se descarga como archivo). */
  @Get()
  json(
    @CurrentUser() user: AuthUserPayload,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="ferfinance-respaldo-${localTodayKey()}.json"`,
    );
    res.setHeader('Cache-Control', 'no-store');
    return this.exporter.exportJson(user.userId);
  }

  /** Movimientos en CSV para Excel. */
  @Get('csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  csv(
    @CurrentUser() user: AuthUserPayload,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="ferfinance-movimientos-${localTodayKey()}.csv"`,
    );
    return this.exporter.exportCsv(user.userId);
  }

  /** Importa un respaldo: suma lo que falta, nunca borra ni cambia lo que ya hay. */
  @Post('import')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  import(@CurrentUser() user: AuthUserPayload, @Body() body: unknown) {
    return this.exporter.importJson(user.userId, body);
  }
}
