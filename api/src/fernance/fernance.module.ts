import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { PushModule } from '../push/push.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import {
  FernanceAlertsController,
  FernancePurchasesController,
} from './fernance-alerts.controller';
import { FernanceAlertsService } from './fernance-alerts.service';
import { FernanceBalanceController } from './fernance-balance.controller';
import { FernanceBalanceService } from './fernance-balance.service';
import { FernancePurchasesService } from './fernance-purchases.service';
import { FernanceResponsibilitiesController } from './fernance-responsibilities.controller';
import { FernanceResponsibilitiesService } from './fernance-responsibilities.service';
import { FernanceXlsxService } from './fernance-xlsx.service';
import {
  FernanceAccountsController,
  FernanceCategoriesController,
  FernanceCreditAdjustmentsController,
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
import {
  FernanceForecastController,
  FernanceGoalsController,
  FernanceScenariosController,
} from './fernance-forecast.controller';
import { FernanceDashboardService } from './fernance-dashboard.service';
import { FernanceForecastService } from './fernance-forecast.service';
import { FernanceGoalsService } from './fernance-goals.service';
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
import { FernanceOpenCreditsService } from './fernance-open-credits.service';
import { FernanceIncomesService } from './fernance-incomes.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import { FernanceLookalikesService } from './fernance-lookalikes.service';
import { FernanceRequestKeysService } from './fernance-request-keys.service';
import { FernanceMaintenanceService } from './fernance-maintenance.service';
import { FernanceQuickService } from './fernance-quick.service';
import { FernanceReconcileService } from './fernance-reconcile.service';
import { FernanceSummaryService } from './fernance-summary.service';
import { FernanceTransactionsService } from './fernance-transactions.service';
import { FinanceExportService } from './finance-export.service';

@Module({
  // Los avisos salen por las mismas vías de HabitFer (notificación, correo y WhatsApp).
  imports: [PushModule, MailModule, WhatsappModule],
  controllers: [
    FernanceAccountsController,
    FernanceIncomesController,
    FernanceCreditsController,
    FernanceCreditPaymentsController,
    FernanceCreditAdjustmentsController,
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
    FernanceForecastController,
    FernanceScenariosController,
    FernanceGoalsController,
    FernanceAlertsController,
    FernancePurchasesController,
    FernanceResponsibilitiesController,
    FernanceBalanceController,
  ],
  providers: [
    FernanceLedgerService,
    FernanceRequestKeysService,
    FernanceLookalikesService,
    FernanceAccountsService,
    FernanceCategoriesService,
    FernanceIncomesService,
    FernanceOpenCreditsService,
    FernanceCreditsService,
    FernanceCreditFinanceService,
    FernanceCreditPaymentsService,
    FernanceReconcileService,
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
    FernanceForecastService,
    FernanceDashboardService,
    FernanceGoalsService,
    FernanceAlertsService,
    FernancePurchasesService,
    FernanceXlsxService,
    FernanceResponsibilitiesService,
    FernanceBalanceService,
  ],
  exports: [FinanceExportService],
})
export class FernanceModule {}
