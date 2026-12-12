import { Module } from '@nestjs/common';
import { OAuthController, OAuthWellKnownController } from './oauth.controller';
import { OAuthService } from './oauth.service';

/** Permisos para asistentes (Claude, ChatGPT): OAuth 2.1 con PKCE y registro dinámico. */
@Module({
  controllers: [OAuthWellKnownController, OAuthController],
  providers: [OAuthService],
  exports: [OAuthService],
})
export class OAuthModule {}
