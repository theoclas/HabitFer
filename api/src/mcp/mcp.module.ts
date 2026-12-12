import { Module } from '@nestjs/common';
import { NutritionModule } from '../nutrition/nutrition.module';
import { OAuthModule } from '../oauth/oauth.module';
import { McpController } from './mcp.controller';

/** El servidor MCP de HabitFer para asistentes conectados (hoy, las herramientas de NutriFer). */
@Module({
  imports: [OAuthModule, NutritionModule],
  controllers: [McpController],
})
export class McpModule {}
