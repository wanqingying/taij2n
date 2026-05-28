import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

async function bootstrap() {
	const app = await NestFactory.create(AppModule);
	const port = process.env.PORT ?? 3000;
	await app.listen(port);
	console.log(`应用启动成功，端口: ${port}`);
}

bootstrap();
