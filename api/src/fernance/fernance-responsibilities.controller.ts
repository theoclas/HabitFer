import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  CurrentUser,
  type AuthUserPayload,
} from '../common/decorators/current-user.decorator';
import { ResponsibilitiesQuery } from './dto/responsibilities.dto';
import { FernanceResponsibilitiesService } from './fernance-responsibilities.service';

/**
 * Responsabilidades: los pagos de cada mes que no son deudas. Se crean, editan, pausan, pagan y saltan con las rutas
 * de los fijos (`/fernance/recurring`); aquí está la vista del mes con sus totales.
 */
@Controller('fernance/responsibilities')
@UseGuards(JwtAuthGuard)
export class FernanceResponsibilitiesController {
  constructor(private responsibilities: FernanceResponsibilitiesService) {}

  @Get()
  view(
    @CurrentUser() user: AuthUserPayload,
    @Query() q: ResponsibilitiesQuery,
  ) {
    return this.responsibilities.view(user.userId, {
      month: q.month,
      book: q.book,
      brief: q.breve === '1',
    });
  }
}
