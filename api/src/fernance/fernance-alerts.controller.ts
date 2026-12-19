import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  CurrentUser,
  type AuthUserPayload,
} from '../common/decorators/current-user.decorator';
import {
  AlertKeyDto,
  AlertSettingsDto,
  DismissAlertDto,
} from './dto/alerts.dto';
import { PurchaseDto } from './dto/purchase.dto';
import { FernanceAlertsService } from './fernance-alerts.service';
import { FernancePurchasesService } from './fernance-purchases.service';

/** Los cálculos se piden mientras se escribe: más pedidos por minuto (son POST, el service worker no los guarda). */
const PREVIEW_LIMIT = { default: { limit: 300, ttl: 60000 } };

/**
 * Avisos de FerFinance: los de hoy (salen de cálculos y reglas que se pueden revisar), ocultar y volver a mostrar, y
 * cómo llegan por fuera de la app. Nada de aquí mueve plata.
 */
@Controller('fernance/alerts')
@UseGuards(JwtAuthGuard)
export class FernanceAlertsController {
  constructor(private alerts: FernanceAlertsService) {}

  @Get()
  list(@CurrentUser() user: AuthUserPayload) {
    return this.alerts.list(user.userId);
  }

  /** Oculta un aviso mientras siga igual (si cambia, vuelve). */
  @Post('dismiss')
  dismiss(@CurrentUser() user: AuthUserPayload, @Body() dto: DismissAlertDto) {
    return this.alerts.dismiss(user.userId, dto);
  }

  @Post('restore')
  restore(@CurrentUser() user: AuthUserPayload, @Body() dto: AlertKeyDto) {
    return this.alerts.restore(user.userId, dto.key);
  }

  @Get('settings')
  settings(@CurrentUser() user: AuthUserPayload) {
    return this.alerts.settings(user.userId);
  }

  @Put('settings')
  saveSettings(
    @CurrentUser() user: AuthUserPayload,
    @Body() dto: AlertSettingsDto,
  ) {
    return this.alerts.saveSettings(user.userId, dto);
  }

  /** Manda ya el resumen de hoy por las vías encendidas, para probar. */
  @Post('test')
  @Throttle({ default: { limit: 3, ttl: 60000 } })
  test(@CurrentUser() user: AuthUserPayload) {
    return this.alerts.test(user.userId);
  }
}

/** «¿Puedo permitirme esta compra?»: simular (no guarda) y guardar las compras que estás pensando. */
@Controller('fernance/purchases')
@UseGuards(JwtAuthGuard)
export class FernancePurchasesController {
  constructor(private purchases: FernancePurchasesService) {}

  /** Las seis opciones y la conclusión. No guarda nada ni mueve plata. */
  @Post('preview')
  @Throttle(PREVIEW_LIMIT)
  preview(@CurrentUser() user: AuthUserPayload, @Body() dto: PurchaseDto) {
    return this.purchases.preview(user.userId, dto);
  }

  @Get()
  list(@CurrentUser() user: AuthUserPayload) {
    return this.purchases.list(user.userId);
  }

  @Post()
  create(@CurrentUser() user: AuthUserPayload, @Body() dto: PurchaseDto) {
    return this.purchases.create(user.userId, dto);
  }

  @Put(':id')
  update(
    @CurrentUser() user: AuthUserPayload,
    @Param('id') id: string,
    @Body() dto: PurchaseDto,
  ) {
    return this.purchases.update(user.userId, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.purchases.remove(user.userId, id);
  }

  /** Vuelve a calcular una compra guardada con tus datos de hoy. */
  @Post(':id/preview')
  @Throttle(PREVIEW_LIMIT)
  previewSaved(@CurrentUser() user: AuthUserPayload, @Param('id') id: string) {
    return this.purchases.previewSaved(user.userId, id);
  }
}
