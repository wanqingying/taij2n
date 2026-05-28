package com.example.userapi.config;

import org.springframework.amqp.core.*;
import org.springframework.amqp.rabbit.connection.ConnectionFactory;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.amqp.support.converter.JacksonJsonMessageConverter;
import org.springframework.amqp.support.converter.MessageConverter;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class RabbitConfig {

	public static final String EMAIL_QUEUE = "email.queue";
	public static final String EMAIL_EXCHANGE = "email.exchange";
	public static final String EMAIL_ROUTING = "email.send";

	@Bean
	public Queue emailQueue() {
		return QueueBuilder.durable(EMAIL_QUEUE).build();
	}

	@Bean
	public DirectExchange emailExchange() {
		return new DirectExchange(EMAIL_EXCHANGE, true, false);
	}

	@Bean
	public Binding emailBinding(Queue emailQueue, DirectExchange emailExchange) {
		return BindingBuilder.bind(emailQueue).to(emailExchange).with(EMAIL_ROUTING);
	}

	// 使用 Spring AMQP 4.x 原生支持 Jackson 3.x 的消息转换器
	@Bean
	public MessageConverter messageConverter() {
		return new JacksonJsonMessageConverter();
	}

	@Bean
	public RabbitTemplate rabbitTemplate(ConnectionFactory connectionFactory, MessageConverter messageConverter) {
		RabbitTemplate template = new RabbitTemplate(connectionFactory);
		template.setMessageConverter(messageConverter);
		return template;
	}
}
