import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  CurrentUser,
  type AuthUserPayload,
} from '../common/decorators/current-user.decorator';
import { SummaryQuery } from './dto/credit.dto';
import { FernanceBalanceService } from './fernance-balance.service';

/**
 * El balance: lo que entra y lo que sale, cuándo y de qué (con lo que se espera hasta el final del periodo). Usa los
 * mismos filtros del resumen: una cuenta, un libro o todo, y un periodo de hasta un año. Solo lee.
 */
@Controller('fernance/balance')
@UseGuards(JwtAuthGuard)
export class FernanceBalanceController {
  constructor(private balance: FernanceBalanceService) {}

  @Get()
  view(@CurrentUser() user: AuthUserPayload, @Query() q: SummaryQuery) {
    return this.balance.view(user.userId, {
      accountId: q.accountId,
      book: q.book,
      from: q.from,
      to: q.to,
    });
  }
}
