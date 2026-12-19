import { Module } from '@nestjs/common';
import {
  FernanceAccountsController,
  FernanceCategoriesController,
  FernanceCreditPaymentsController,
  FernanceCreditsController,
  FernanceEngineController,
  FernanceExportController,
  FernanceIncomesController,
  FernanceInstallmentsController,
  FernanceMovementsController,
  FernanceQuickController,
  FernanceSummaryController,
  FernanceTransactionsController,
} from './fernance.controller';
import {
  FernanceCardsController,
  FernanceFxController,
  FernancePlanningController,
  FernancePlansController,
  FernanceRecurringController,
} from './fernance-planning.controller';
import { FernanceCardsService } from './fernance-cards.service';
import { FernanceFxService } from './fernance-fx.service';
import { FernancePlanningService } from './fernance-planning.service';
import { FernancePlansService } from './fernance-plans.service';
import { FernanceRecurringService } from './fernance-recurring.service';
import { FernanceAccountsService } from './fernance-accounts.service';
import { FernanceCategoriesService } from './fernance-categories.service';
import { FernanceCreditFinanceService } from './fernance-credit-finance.service';
import { FernanceCreditPaymentsService } from './fernance-credit-payments.service';
import { FernanceCreditsService } from './fernance-credits.service';
import { FernanceIncomesService } from './fernance-incomes.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import { FernanceMaintenanceService } from './fernance-maintenance.service';
import { FernanceQuickService } from './fernance-quick.service';
import { FernanceSummaryService } from './fernance-summary.service';
import { FernanceTransactionsService } from './fernance-transactions.service';
import { FinanceExportService } from './finance-export.service';

@Module({
  controllers: [
    FernanceAccountsController,
    FernanceIncomesController,
    FernanceCreditsController,
    FernanceCreditPaymentsController,
    FernanceEngineController,
    FernanceInstallmentsController,
    FernanceSummaryController,
    FernanceTransactionsController,
    FernanceMovementsController,
    FernanceCategoriesController,
    FernanceQuickController,
    FernanceExportController,
    FernanceCardsController,
    FernanceFxController,
    FernanceRecurringController,
    FernancePlansController,
    FernancePlanningController,
  ],
  providers: [
    FernanceLedgerService,
    FernanceAccountsService,
    FernanceCategoriesService,
    FernanceIncomesService,
    FernanceCreditsService,
    FernanceCreditFinanceService,
    FernanceCreditPaymentsService,
    FernanceTransactionsService,
    FernanceQuickService,
    FernanceSummaryService,
    FernanceMaintenanceService,
    FinanceExportService,
    FernanceFxService,
    FernanceCardsService,
    FernanceRecurringService,
    FernancePlansService,
    FernancePlanningService,
  ],
  exports: [FinanceExportService],
})
export class FernanceModule {}
