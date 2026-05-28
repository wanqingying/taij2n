import { Module } from "@nestjs/common";
import { HealthModule } from "./apis/health/health.module";
import { PingModule } from "./apis/ping/ping.module";

@Module({
	imports: [HealthModule, PingModule],
})
export class AppModule {}
