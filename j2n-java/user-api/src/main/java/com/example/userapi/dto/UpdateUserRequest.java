package com.example.userapi.dto;

import jakarta.validation.constraints.*;
import lombok.Data;

@Data
public class UpdateUserRequest {

    @Size(max = 100)
    private String fullName;

    @Size(max = 20)
    private String phone;

    @Min(0) @Max(150)
    private Integer age;

    private String avatarUrl;

    private Boolean isActive;
}
