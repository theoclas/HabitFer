import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.module';
import { CoachModule } from './coach/coach.module';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { envValidationSchema } from './config/env.validation';
import { ExportModule } from './export/export.module';
import { OriginGuard } from './common/guards/origin.guard';
import { FernanceModule } from './fernance/fernance.module';
import { FitModule } from './fit/fit.module';
import { HabitsModule } from './habits/habits.module';
import { MailModule } from './mail/mail.module';
import { McpModule } from './mcp/mcp.module';
import { MoodsModule } from './moods/moods.module';
import { NutritionModule } from './nutrition/nutrition.module';
import { OAuthModule } from './oauth/oauth.module';
import { PrismaModule } from './prisma/prisma.module';
import { ProyecFerModule } from './proyecfer/proyecfer.module';
import { PushModule } from './push/push.module';
import { RemindersModule } from './reminders/reminders.module';
import { StatsModule } from './stats/stats.module';
import { TasksModule } from './tasks/tasks.module';
import { UsersModule } from './users/users.module';
import { WhatsappModule } from './whatsapp/whatsapp.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: envValidationSchema,
    }),
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60000,
        limit: 100,
      },
    ]),
    ScheduleModule.forRoot(),
    PrismaModule,
    AuthModule,
    HabitsModule,
    MoodsModule,
    TasksModule,
    PushModule,
    MailModule,
    WhatsappModule,
    RemindersModule,
    StatsModule,
    ExportModule,
    CoachModule,
    UsersModule,
    ProyecFerModule,
    FernanceModule,
    NutritionModule,
    FitModule,
    OAuthModule,
    McpModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: OriginGuard },
  ],
})
export class AppModule {}
