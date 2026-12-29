import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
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
  CapacityDto,
  EvolutionDto,
  GoalDto,
  PreviewScenarioDto,
  ProjectionQuery,
  ScenarioDto,
  SettingsDto,
  StrategiesDto,
  UpdateGoalDto,
} from './dto/forecast.dto';
import { FernanceDashboardService } from './fernance-dashboard.service';
import { FernanceForecastService } from './fernance-forecast.service';
import { FernanceGoalsService } from './fernance-goals.service';

/** Los cálculos se piden mientras se mueve un valor: más pedidos por minuto (son POST, el service worker no los guarda). */
const PREVIEW_LIMIT = { default: { limit: 300, ttl: 60000 } };

/**
 * Planear: la proyección de la plata, la salud financiera, la capacidad de endeudamiento y las estrategias para salir
 * de deudas. Nada de aquí mueve plata.
 */
@Controller('fernance/forecast')
@UseGuards(JwtAuthGuard)
export class FernanceForecastController {
  constructor(
    private forecast: FernanceForecastService,
    private dashboard: FernanceDashboardService,
  ) {}

  @Get('projection')
  projection(
    @CurrentUser() user: AuthUserPayload,
    @Query() q: ProjectionQuery,
  ) {
    return this.forecast.projection(user.userId, q);
  }

  @Get('health')
  health(@CurrentUser() user: AuthUserPayload) {
    return this.forecast.health(user.userId);
  }

  @Get('settings')
  settings(@CurrentUser() user: AuthUserPayload) {
    return this.forecast.settings(user.userId);
  }

  @Put('settings')
  saveSettings(@CurrentUser() user: AuthUserPayload, @Body() dto: SettingsDto) {
    return this.forecast.saveSettings(user.userId, dto);
  }

  @Post('capacity')
  @Throttle(PREVIEW_LIMIT)
  capacity(@CurrentUser() user: AuthUserPayload, @Body() dto: CapacityDto) {
    return this.forecast.capacity(user.userId, dto);
  }

  @Post('strategies')
  @Throttle(PREVIEW_LIMIT)
  strategies(@CurrentUser() user: AuthUserPayload, @Body() dto: StrategiesDto) {
    return this.forecast.strategies(user.userId, dto);
  }

  /** Tablero de créditos: el compromiso frente a tus ingresos y el flujo de caja mes a mes (real y proyectado). */
  @Get('dashboard')
  dashboardView(@CurrentUser() user: AuthUserPayload) {
    return this.dashboard.view(user.userId);
  }

  /** Tablero de créditos: cómo baja la deuda en tres escenarios. Nada se guarda. */
  @Post('evolution')
  @HttpCode(200)
  @Throttle(PREVIEW_LIMIT)
  evolution(@CurrentUser() user: AuthUserPayload, @Body() dto: EvolutionDto) {
    return this.dashboard.evolution(user.userId, dto);
  }

  /** «¿Qué pasa si pagas más?»: todos los puntos del deslizador de una vez. */
  @Get('path')
  path(@CurrentUser() user: AuthUserPayload) {
    return this.forecast.path(user.userId);
  }
}

/** Escenarios: simulaciones guardadas. Nunca cambian tus cuentas, créditos, tarjetas ni planes. */
@Controller('fernance/scenarios')
@UseGuards(JwtAuthGuard)
export class FernanceScenariosController {
  constructor(private forecast: FernanceForecastService) {}

  @Get()
  list(@CurrentUser() user: AuthUserPayload) {
    return this.forecast.scenarios(user.userId);
  }

  @Post('preview')
  @Throttle(PREVIEW_LIMIT)
  preview(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: PreviewScenarioDto,
  ) {
    return this.forecast.previewScenario(user.userId, dto);
  }

  @Post()
  create(@CurrentUser() user: AuthUserPayload, @Body() dto: ScenarioDto) {
    return this.forecast.createScenario(user.userId, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.forecast.getScenario(user.userId, id);
  }

  /** Antes y después del escenario guardado. */
  @Post(':id/preview')
  @Throttle(PREVIEW_LIMIT)
  previewSaved(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.forecast.previewSaved(user.userId, id);
  }

  @Put(':id')
  update(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: ScenarioDto,
  ) {
    return this.forecast.updateScenario(user.userId, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.forecast.removeScenario(user.userId, id);
  }
}

/** Metas: ahorro, fondo de emergencia, compras, salir de deudas y bajar la carga. */
@Controller('fernance/goals')
@UseGuards(JwtAuthGuard)
export class FernanceGoalsController {
  constructor(private goals: FernanceGoalsService) {}

  @Get()
  list(@CurrentUser() user: AuthUserPayload) {
    return this.goals.list(user.userId);
  }

  @Post()
  create(@CurrentUser() user: AuthUserPayload, @Body() dto: GoalDto) {
    return this.goals.create(user.userId, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateGoalDto,
  ) {
    return this.goals.update(user.userId, id, dto);
  }

  @Post(':id/archive')
  archive(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.goals.archive(user.userId, id);
  }

  @Post(':id/restore')
  restore(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.goals.restore(user.userId, id);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.goals.remove(user.userId, id);
  }
}
