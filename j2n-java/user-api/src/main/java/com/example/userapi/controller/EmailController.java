package com.example.userapi.controller;

import com.example.userapi.dto.SendEmailRequest;
import com.example.userapi.mq.EmailProducer;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/emails")
@RequiredArgsConstructor
public class EmailController {

    private final EmailProducer emailProducer;

    // POST /emails/send — 发送邮件（写入 MQ）
    @PostMapping("/send")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public Map<String, String> send(@Valid @RequestBody SendEmailRequest req) {
        emailProducer.send(req);
        return Map.of("status", "queued", "to", req.to(), "subject", req.subject());
    }
}
