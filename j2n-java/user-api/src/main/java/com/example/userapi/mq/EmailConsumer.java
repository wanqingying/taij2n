package com.example.userapi.mq;

import com.example.userapi.config.RabbitConfig;
import com.example.userapi.dto.SendEmailRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.stereotype.Component;

@Component
public class EmailConsumer {

	// 该 logger 名称对应 logback-spring.xml 中的单独 logger 配置，输出到 mq-consumer.log
	private static final Logger log = LoggerFactory.getLogger(EmailConsumer.class);

	@RabbitListener(queues = RabbitConfig.EMAIL_QUEUE)
	public void onMessage(SendEmailRequest req) {
		log.info("[MQ-RECV] 收到邮件任务: to={} subject={} content={}",
				req.to(), req.subject(), req.content());

		// 模拟发送邮件（实际接入邮件服务时替换此处）
		log.info("[MQ-DONE] 邮件处理完成: to={}", req.to());
	}
}
