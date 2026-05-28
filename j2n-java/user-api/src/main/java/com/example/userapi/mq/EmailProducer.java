package com.example.userapi.mq;

import com.example.userapi.config.RabbitConfig;
import com.example.userapi.dto.SendEmailRequest;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class EmailProducer {

	private static final Logger log = LoggerFactory.getLogger(EmailProducer.class);

	private final RabbitTemplate rabbitTemplate;

	public void send(SendEmailRequest req) {
		rabbitTemplate.convertAndSend(RabbitConfig.EMAIL_EXCHANGE, RabbitConfig.EMAIL_ROUTING, req);
		log.info("[MQ-SEND] 邮件消息已发送 to={} subject={}", req.to(), req.subject());
	}
}
